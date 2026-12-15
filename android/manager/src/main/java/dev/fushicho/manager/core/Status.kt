// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.util.Locale

/** Size of the manager's work files (staged, recovered and patched APKs). */
object WorkFiles {
    /** Total size of the regular files under [dirs]; symlinks aren't followed. */
    fun size(dirs: List<File>): Long = dirs.sumOf(::sizeOf)

    private fun sizeOf(f: File): Long = when {
        java.nio.file.Files.isSymbolicLink(f.toPath()) -> 0L
        f.isFile -> f.length()
        f.isDirectory -> f.listFiles().orEmpty().sumOf(::sizeOf)
        else -> 0L
    }

    /** 0 B, 812 KB, 3.4 MB, 1.20 GB. */
    fun human(bytes: Long): String {
        val b = bytes.coerceAtLeast(0)
        return when {
            b < 1024 -> "$b B"
            b < 1024 * 1024 -> "${(b + 1023) / 1024} KB"
            b < 1024L * 1024 * 1024 -> String.format(Locale.ROOT, "%.1f MB", b / (1024.0 * 1024))
            else -> String.format(Locale.ROOT, "%.2f GB", b / (1024.0 * 1024 * 1024))
        }
    }
}

/** The status lines at the top of the manager. */
object StatusText {
    fun discordLine(d: InstalledDiscord?): String =
        if (d == null) "Discord: not installed"
        else "Discord ${d.versionName ?: "?"} (${d.versionCode}) · ${d.packageName}"

    fun stateLine(state: DiscordState, loader: String?): String = when (state) {
        DiscordState.NOT_INSTALLED -> "Install Discord from the Play Store, or use APK files."
        DiscordState.OFFICIAL -> "Official app, not patched. Installing Fushicho replaces it (you will be logged out)."
        DiscordState.FUSHICHO_OURS -> "Fushicho loader ${loader ?: "?"}, patched by this manager. Updates keep your login."
        DiscordState.FUSHICHO_OTHER_KEY -> "Fushicho loader ${loader ?: "?"}, but signed with another key " +
            "(another manager install). Re-patching has to uninstall it first."
        DiscordState.OTHER_PATCH -> "Patched by another mod. Installing Fushicho has to uninstall it first."
    }

    /** One line for the install log's environment header. */
    fun forLog(d: InstalledDiscord?, state: DiscordState): String =
        if (d == null) "not installed"
        else "${d.packageName} ${d.versionName ?: "?"} (${d.versionCode}), state ${state.name}" +
            (d.embeddedLoaderVersion?.let { ", loader $it" } ?: "")
}
