// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Context
import android.content.pm.PackageManager
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.Checksums
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.FushichoFolder
import dev.fushicho.manager.core.HomeCards
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.InstalledDiscord
import dev.fushicho.manager.core.LSPatchLayout
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices
import java.io.File

/** One Discord on the phone, as the home and plugins screens show it. */
class InstalledApp(
    val info: InstalledDiscord,
    val state: DiscordState,
    val label: String?,
    /** The separate app installed beside the official Discord (PatchChoices.separatePackage). */
    val separate: Boolean,
    /** Patched with files access: its documents provider (LSPatch) is there. */
    val filesAccess: Boolean,
)

/** Reads every installed Discord (official channels and the separate app). Off the main thread: it opens APKs. */
object InstalledApps {

    /** The separate app's package name from the saved patch choices, if it is a valid one. */
    fun separatePackage(context: Context): String? {
        val prefs = context.getSharedPreferences(PatchChoiceKeys.PREFS, Context.MODE_PRIVATE)
        val name = prefs.getString(PatchChoiceKeys.SEPARATE_PACKAGE, null) ?: PatchChoices.DEFAULT_SEPARATE_PACKAGE
        return name.takeIf { PatchChoices.packageProblem(it) == null }
    }

    fun read(context: Context, ourKeySha: String?): List<InstalledApp> {
        val pm = context.packageManager
        val scratch = Workspace(context).scratch
        val separate = separatePackage(context)
        val packages = HomeCards.packages(separate) { isInstalled(pm, it) }
        return packages.mapNotNull { pkg ->
            val isSeparate = pkg !in Fushicho.DISCORD_PACKAGES
            val info = if (isSeparate) readOther(pm, pkg, scratch) else DiscordInfo.findPackage(pm, pkg, scratch)?.summary
            info?.let {
                InstalledApp(
                    info = it,
                    state = InstallPlans.state(it, ourKeySha),
                    label = label(pm, pkg),
                    separate = isSeparate,
                    filesAccess = hasDocumentsProvider(pm, pkg),
                )
            }
        }
    }

    fun isInstalled(pm: PackageManager, pkg: String): Boolean = try {
        pm.getPackageInfo(pkg, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun label(pm: PackageManager, pkg: String): String? = runCatching {
        @Suppress("DEPRECATION")
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    }.getOrNull()

    @Suppress("DEPRECATION") // int-flag overload: deprecated on API 33+, works on every supported version.
    fun hasDocumentsProvider(pm: PackageManager, pkg: String): Boolean =
        runCatching { pm.resolveContentProvider(FushichoFolder.authorityFor(pkg), 0) }.getOrNull()?.packageName == pkg

    /**
     * Like [DiscordInfo.findPackage], for the separate app (whose name isn't one of Discord's own).
     * Android may hide an app with another name from the manager (package visibility), in which
     * case it simply isn't listed.
     */
    @Suppress("DEPRECATION")
    private fun readOther(pm: PackageManager, pkg: String, scratch: File): InstalledDiscord? {
        val info = try {
            pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_META_DATA)
        } catch (e: PackageManager.NameNotFoundException) {
            return null
        }
        val app = info.applicationInfo ?: return null
        val base = app.sourceDir?.let(::File)
        val patched = app.metaData?.containsKey(LSPatchLayout.MANIFEST_META_KEY) == true ||
            (base != null && runCatching { ApkZip.isLSPatched(base) }.getOrDefault(false))
        val loader = if (patched && base != null) {
            val tmp = File(scratch, "inspect-separate-${System.nanoTime()}.apk")
            try {
                if (ApkZip.extractModule(base, Fushicho.LOADER_PACKAGE, tmp)) DiscordInfo.archiveVersion(pm, tmp) ?: "unknown" else null
            } catch (e: Exception) {
                "unknown"
            } finally {
                tmp.delete()
            }
        } else null
        val signing = info.signingInfo
        val signers = when {
            signing == null -> emptyList()
            signing.hasMultipleSigners() -> signing.apkContentsSigners.orEmpty().toList()
            else -> signing.signingCertificateHistory.orEmpty().toList()
        }
        return InstalledDiscord(pkg, info.versionName, info.longVersionCode, patched, loader,
            signers.map { Checksums.sha256(it.toByteArray()) }.toSet())
    }
}
