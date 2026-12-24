// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.IOException

/**
 * Tells whether the patched APKs a run left to be installed are still the ones it wrote. A later run
 * writes into the same folder under the same names; when that run fails or is killed half-way, its
 * files must not be installed as the finished set (worse, after uninstalling the official Discord
 * for them).
 */
object ReadyApks {
    /** One line per file: its size, when it was last written, and its path. */
    fun describe(files: List<File>): String = files.joinToString("\n") { "${it.length()} ${it.lastModified()} ${it.path}" }

    /** The files in [saved] (from [describe]), or null when one is gone or was written again since. */
    fun unchanged(saved: String?): List<File>? {
        val lines = saved.orEmpty().split('\n').filter { it.isNotEmpty() }
        if (lines.isEmpty()) return null
        return lines.map { line ->
            val parts = line.split(' ', limit = 3)
            if (parts.size != 3) return null
            val file = File(parts[2])
            if (!file.isFile || file.length().toString() != parts[0] || file.lastModified().toString() != parts[1]) return null
            file
        }
    }

    /**
     * Whether Android has installed [files] although the manager never got the result: when the user
     * swipes the manager away right after confirming, its task is gone, and Android 14 and newer
     * don't start it again for the result. [installedBase] is the base APK of the installed app and
     * [installedAt] when it was last updated. Only the same file, byte for byte, counts.
     */
    fun wereInstalled(files: List<File>, installedBase: File?, installedAt: Long): Boolean {
        val base = files.firstOrNull { !it.name.startsWith(LSPatchLayout.SPLIT_PREFIX) } ?: return false
        if (installedBase == null || installedAt < files.maxOf { it.lastModified() } || installedBase.length() != base.length()) return false
        return try {
            Checksums.sha256(base) == Checksums.sha256(installedBase)
        } catch (e: IOException) {
            false
        }
    }

    /**
     * Whether APKs signed with the key [signedWith] may still be installed now that the manager's
     * key is [current]. After another key was restored they no longer fit: the manager decides by
     * its current key whether the installed Discord can be updated in place.
     */
    fun sameKey(signedWith: String?, current: String?): Boolean =
        signedWith != null && current != null && signedWith.equals(current, ignoreCase = true)
}
