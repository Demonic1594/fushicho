// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * Puts new content in a file that exists, through Android's file provider. Writing there empties
 * the file first, so on a full phone a plain write would leave neither the new content nor the old.
 */
object ReplaceFile {
    /** The folder the file is in; [T] is how it names a file. */
    interface Folder<T : Any> {
        /** The file to replace. */
        val old: T
        fun readOld(): ByteArray

        /** A new empty file next to [old], or null when the folder can't have one. */
        fun createTemp(): T?
        fun write(doc: T, bytes: ByteArray)

        /** Gives [temp] the old file's name, in its place. False when the provider can't. */
        fun renameOver(temp: T): Boolean
        fun delete(doc: T)
    }

    /** Throws when the new content can't be written; the old content is there then. */
    fun <T : Any> replace(folder: Folder<T>, bytes: ByteArray) {
        val temp = runCatching { folder.createTemp() }.getOrNull()
        if (temp != null) {
            try {
                folder.write(temp, bytes)
            } catch (e: Exception) {
                runCatching { folder.delete(temp) }
                throw e
            }
            if (runCatching { folder.renameOver(temp) }.getOrDefault(false)) return
            runCatching { folder.delete(temp) }
        }
        val before = folder.readOld()
        try {
            folder.write(folder.old, bytes)
        } catch (e: Exception) {
            runCatching { folder.write(folder.old, before) }
            throw e
        }
    }
}
