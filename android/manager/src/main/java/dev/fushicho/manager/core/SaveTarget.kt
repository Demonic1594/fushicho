// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * The document the user chose in Android's "save as" picker. The picker makes a new, empty file, but
 * it can also return a file that was already there (after asking whether to overwrite it), with its
 * old content still in it: for a key backup, maybe the only copy of that key.
 */
interface SaveTarget {
    /** True only when it is certain that the document holds nothing. */
    fun isEmpty(): Boolean

    /** Replaces the document's content. */
    fun write(bytes: ByteArray)

    fun delete()

    companion object {
        /** The user changed their mind: removes the empty file the picker made, never one with content. */
        fun discard(target: SaveTarget) {
            if (target.isEmpty()) target.delete()
        }

        /**
         * Writes what [content] makes into [target]. [content] runs first, so when it fails nothing
         * has been touched. A new file is removed on any failure; an older one is never deleted.
         */
        fun save(target: SaveTarget, content: () -> ByteArray) {
            val isNew = target.isEmpty()
            try {
                target.write(content())
            } catch (e: Throwable) {
                if (isNew) target.delete()
                throw e
            }
        }
    }
}
