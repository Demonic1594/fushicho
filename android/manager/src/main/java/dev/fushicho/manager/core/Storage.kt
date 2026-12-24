// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.util.Locale

/**
 * Free-space estimate for one patch-and-install run. All of it happens on the data partition:
 *
 * - staged copies of the input APKs (picked files or originals recovered from a patched install),
 * - LSPatch's output: about as big as the input. It holds the untouched original APK and points to
 *   the files inside that one instead of storing them again. An APK that the manager writes again
 *   afterwards ([PostPatch]) does hold them twice (`PatchedSizeTest` measures both),
 * - Android's install session, which copies the output again before installing it,
 * - LSPatch's copy of the original APK, made when the patched Discord starts for the first time,
 * - plus a margin for the loader, dex optimisation and Discord's own files.
 */
object Storage {
    const val MARGIN_BYTES = 200L * 1024 * 1024

    /**
     * [inputBytes]: the unpatched APKs ([ApkZip.originalSize]). [rewrittenBytes]: those of them that
     * are written again after LSPatch ([PostPatch.rewrittenBytes]).
     */
    fun requiredBytes(inputBytes: Long, stagedBytes: Long, rewrittenBytes: Long = 0): Long {
        require(inputBytes >= 0 && stagedBytes >= 0 && rewrittenBytes in 0..inputBytes)
        val output = inputBytes + rewrittenBytes
        val session = output
        val firstStart = inputBytes
        return stagedBytes + output + session + firstStart + MARGIN_BYTES
    }

    /**
     * Null if there is enough space, otherwise a message for the user. [reclaimedBytes]: files of an
     * earlier run that this run deletes before it writes its own.
     */
    fun check(inputBytes: Long, stagedBytes: Long, freeBytes: Long, reclaimedBytes: Long = 0, rewrittenBytes: Long = 0): String? {
        val need = requiredBytes(inputBytes, stagedBytes, rewrittenBytes)
        val free = maxOf(freeBytes, 0) + reclaimedBytes
        if (free >= need) return null
        return "Not enough free storage: patching Discord needs about ${mb(need)}, but only " +
            "${mb(free)} is free. Free up ${mb(need - free)} and try again."
    }

    fun mb(bytes: Long): String = String.format(Locale.ROOT, "%d MB", (bytes + 1024 * 1024 - 1) / (1024 * 1024))
}
