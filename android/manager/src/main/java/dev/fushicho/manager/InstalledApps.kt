// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Context
import android.content.pm.PackageManager
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.FushichoFolder
import dev.fushicho.manager.core.HomeCards
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.InstalledDiscord
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices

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
        val packages = HomeCards.packages(separate) { DiscordInfo.isInstalled(pm, it) }
        return packages.mapNotNull { pkg ->
            // findPackage also reads the separate copy: an app under that name counts only when it
            // is a copy this manager made (its manifest names the Discord it came from).
            val info = runCatching { DiscordInfo.findPackage(pm, pkg, scratch)?.summary }.getOrNull()
            info?.let {
                InstalledApp(
                    info = it,
                    state = InstallPlans.state(it, ourKeySha),
                    label = label(pm, pkg),
                    separate = pkg !in Fushicho.DISCORD_PACKAGES,
                    filesAccess = hasDocumentsProvider(pm, pkg),
                )
            }
        }
    }

    /** The label Android shows for [pkg] (the patched app's chosen name), or null. */
    fun label(pm: PackageManager, pkg: String): String? = runCatching {
        @Suppress("DEPRECATION")
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    }.getOrNull()

    @Suppress("DEPRECATION") // int-flag overload: deprecated on API 33+, works on every supported version.
    fun hasDocumentsProvider(pm: PackageManager, pkg: String): Boolean =
        runCatching { pm.resolveContentProvider(FushichoFolder.authorityFor(pkg), 0) }.getOrNull()?.packageName == pkg
}
