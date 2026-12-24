// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.util.Locale

/**
 * Free-space estimate for one patch-and-install run. All of it happens on the data partition:
 *
 * - staged copies of the input APKs (picked files or originals recovered from a patched install),
 * - LSPatch's output: each patched APK nests the untouched original, so about twice the input,
 * - Android's install session, which copies the output again before installing it,
 * - plus a margin for dex optimisation and Discord's first start.
 */
object Storage {
    const val MARGIN_BYTES = 200L * 1024 * 1024

    /**
     * [inputBytes]: the unpatched APKs. For a Discord that is already patched that is the size of
     * the originals inside it ([ApkZip.originalSize]), about half of its files.
     */
    fun requiredBytes(inputBytes: Long, stagedBytes: Long): Long {
        require(inputBytes >= 0 && stagedBytes >= 0)
        val output = inputBytes * 2
        val session = output
        return stagedBytes + output + session + MARGIN_BYTES
    }

    /**
     * Null if there is enough space, otherwise a message for the user. [reclaimedBytes]: files of an
     * earlier run that this run deletes before it writes its own.
     */
    fun check(inputBytes: Long, stagedBytes: Long, freeBytes: Long, reclaimedBytes: Long = 0): String? {
        val need = requiredBytes(inputBytes, stagedBytes)
        val free = maxOf(freeBytes, 0) + reclaimedBytes
        if (free >= need) return null
        return "Not enough free storage: patching Discord needs about ${mb(need)}, but only " +
            "${mb(free)} is free. Free up ${mb(need - free)} and try again."
    }

    fun mb(bytes: Long): String = String.format(Locale.ROOT, "%d MB", (bytes + 1024 * 1024 - 1) / (1024 * 1024))
}
