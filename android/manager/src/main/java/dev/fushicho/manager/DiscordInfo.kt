// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.Checksums
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstalledDiscord
import dev.fushicho.manager.core.LSPatchLayout
import java.io.File

/** An installed Discord: what the planner needs, plus where its APK files are. */
class FoundDiscord(val summary: InstalledDiscord, val appInfo: ApplicationInfo)

/** Reads Discord's state from PackageManager. Package visibility comes from <queries> in the manifest. */
object DiscordInfo {

    /** The first installed of com.discord, .beta, .alpha (for status, open and uninstall). */
    fun find(pm: PackageManager, scratchDir: File): FoundDiscord? =
        Fushicho.DISCORD_PACKAGES.asSequence().mapNotNull { findPackage(pm, it, scratchDir) }.firstOrNull()

    /**
     * The installed Discord with exactly [packageName] (for example the package of the APKs being
     * installed), or null if that package isn't installed or isn't one of Discord's packages.
     */
    @Suppress("DEPRECATION") // int-flag overloads are deprecated on API 33+ but work on every version we support.
    fun findPackage(pm: PackageManager, packageName: String, scratchDir: File): FoundDiscord? {
        if (packageName !in Fushicho.DISCORD_PACKAGES) return null
        val info = try {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_META_DATA)
        } catch (e: PackageManager.NameNotFoundException) {
            return null
        }
        val app = info.applicationInfo ?: return null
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
            ),
            app,
        )
    }

    /** Version of the loader embedded in a patched base APK, "unknown" if it is there but unreadable. */
    private fun embeddedLoaderVersion(pm: PackageManager, base: File, scratchDir: File): String? {
        val tmp = File(scratchDir, "inspect-loader.apk")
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
}
