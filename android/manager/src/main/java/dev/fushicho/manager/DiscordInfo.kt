// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.Checksums
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstalledDiscord
import dev.fushicho.manager.core.LSPatchLayout
import dev.fushicho.manager.core.ManifestRewriter
import dev.fushicho.manager.core.PatchChoices
import java.io.File

/** An installed Discord: what the planner needs, plus where its APK files are. */
class FoundDiscord(val summary: InstalledDiscord, val appInfo: ApplicationInfo)

/** Reads Discord's state from PackageManager. Package visibility comes from <queries> in the manifest. */
object DiscordInfo {

    /** The first installed of com.discord, .beta, .alpha (for status, open and uninstall). */
    fun find(pm: PackageManager, scratchDir: File): FoundDiscord? =
        Fushicho.DISCORD_PACKAGES.asSequence().mapNotNull { findPackage(pm, it, scratchDir) }.firstOrNull()

    /**
     * The app the next patch run installs to, for status, open and uninstall: the separate copy
     * when [choices] install beside the official Discord (null while it isn't installed), otherwise
     * the first installed Discord ([find]).
     */
    fun findTarget(pm: PackageManager, choices: PatchChoices, scratchDir: File): FoundDiscord? =
        if (choices.besideOfficial) findPackage(pm, choices.separatePackage.trim(), scratchDir) else find(pm, scratchDir)

    /**
     * True if any app is installed as [packageName] and visible to the manager (the manager's
     * manifest lists Discord's packages and [PatchChoices.DEFAULT_SEPARATE_PACKAGE] in <queries>;
     * another name is invisible on Android 11+).
     */
    @Suppress("DEPRECATION")
    fun isInstalled(pm: PackageManager, packageName: String): Boolean = try {
        pm.getPackageInfo(packageName, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    /**
     * The installed Discord with exactly [packageName] (for example the package of the APKs being
     * installed), or null if that package isn't installed or is neither one of Discord's packages
     * nor a separate copy this manager made (an app whose manifest carries
     * [ManifestRewriter.ORIGINAL_PACKAGE_META] naming one of Discord's packages).
     */
    @Suppress("DEPRECATION") // int-flag overloads are deprecated on API 33+ but work on every version we support.
    fun findPackage(pm: PackageManager, packageName: String, scratchDir: File): FoundDiscord? {
        val isDiscord = packageName in Fushicho.DISCORD_PACKAGES
        if (!isDiscord && PatchChoices.packageProblem(packageName) != null) return null
        val info = try {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_META_DATA)
        } catch (e: PackageManager.NameNotFoundException) {
            return null
        }
        val app = info.applicationInfo ?: return null
        val original = if (isDiscord) null else {
            app.metaData?.getString(ManifestRewriter.ORIGINAL_PACKAGE_META)?.takeIf { it in Fushicho.DISCORD_PACKAGES }
                ?: return null
        }
        val base = app.sourceDir?.let(::File)
        val patched = app.metaData?.containsKey(LSPatchLayout.MANIFEST_META_KEY) == true ||
            (base != null && ApkZip.isLSPatched(base))
        val loaderVersion = if (patched && base != null) embeddedLoaderVersion(pm, base, scratchDir) else null
        val signing = info.signingInfo
        val signers = when {
            signing == null -> emptyList()
            signing.hasMultipleSigners() -> signing.apkContentsSigners.orEmpty().toList()
            else -> signing.signingCertificateHistory.orEmpty().toList()
        }
        return FoundDiscord(
            InstalledDiscord(
                packageName = packageName,
                versionName = info.versionName,
                versionCode = info.longVersionCode,
                isLSPatched = patched,
                embeddedLoaderVersion = loaderVersion,
                signerSha256 = signers.map { Checksums.sha256(it.toByteArray()) }.toSet(),
                originalPackage = original,
                partOfSystem = (app.flags and ApplicationInfo.FLAG_SYSTEM) != 0,
                embeddedLoaderId = if (loaderVersion == null || base == null) null
                else ApkZip.entryId(base, LSPatchLayout.MODULES_DIR + Fushicho.LOADER_PACKAGE + ".apk"),
            ),
            app,
        )
    }

    /** Version of the loader embedded in a patched base APK, "unknown" if it is there but unreadable. */
    private fun embeddedLoaderVersion(pm: PackageManager, base: File, scratchDir: File): String? {
        // Unique name: the status refresh and a running job may inspect Discord at the same time.
        val tmp = File(scratchDir, "inspect-loader-${System.nanoTime()}.apk")
        return try {
            if (!ApkZip.extractModule(base, Fushicho.LOADER_PACKAGE, tmp)) null
            else archiveVersion(pm, tmp) ?: "unknown"
        } catch (e: Exception) {
            "unknown"
        } finally {
            tmp.delete()
        }
    }

    /** versionName of an APK file, or null if Android can't parse it. */
    @Suppress("DEPRECATION")
    fun archiveVersion(pm: PackageManager, apk: File): String? =
        pm.getPackageArchiveInfo(apk.path, 0)?.versionName

    @Suppress("DEPRECATION")
    fun archivePackage(pm: PackageManager, apk: File): Pair<String, Long>? =
        pm.getPackageArchiveInfo(apk.path, 0)?.let { it.packageName to it.longVersionCode }

    /**
     * Lower-case SHA-256 of the signing certificates of an APK file (current and, with key rotation,
     * past ones), as Android's own package parser reports them. Empty if Android can't read them, and
     * always on Android 9 and 10 (see [dev.fushicho.manager.core.ApkSignatures.baseSigners]).
     */
    @Suppress("DEPRECATION")
    fun archiveSigners(pm: PackageManager, apk: File): Set<String> {
        val info = pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES) ?: return emptySet()
        val signing = info.signingInfo ?: return emptySet()
        val certs = if (signing.hasMultipleSigners()) signing.apkContentsSigners else signing.signingCertificateHistory
        return certs.orEmpty().map { Checksums.sha256(it.toByteArray()) }.toSet()
    }

    /** Package that installed [packageName] (for example the Play Store), or null if unknown. */
    @Suppress("DEPRECATION")
    fun installerOf(pm: PackageManager, packageName: String): String? = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) pm.getInstallSourceInfo(packageName).installingPackageName
        else pm.getInstallerPackageName(packageName)
    } catch (e: Exception) {
        null
    }
}
