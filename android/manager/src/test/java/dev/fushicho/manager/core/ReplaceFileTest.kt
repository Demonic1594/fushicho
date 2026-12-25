// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ReplaceFileTest {
    /** A folder with room for [room] bytes; a file is emptied before it is written, as on a phone. */
    private class Folder(var room: Int, val temps: Boolean = true, val renames: Boolean = true) : ReplaceFile.Folder<String> {
        val files = mutableMapOf("a.js" to "old text")

        override fun createTemp(): String? = if (temps) ".a.js.1.tmp".also { files[it] = "" } else null
        override fun write(doc: String, bytes: ByteArray) {
            files[doc] = ""
            val free = room - files.values.sumOf { it.length }
            files[doc] = String(bytes).take(free)
            if (bytes.size > free) throw IOException("no space left")
        }
        override fun renameOver(temp: String): Boolean {
            if (renames) files["a.js"] = files.remove(temp)!!
            return renames
        }
        override fun delete(doc: String) { files.remove(doc) }
        override val old = "a.js"
        override fun readOld(): ByteArray = files["a.js"]!!.toByteArray()
    }

    private val new = "a new and longer text".toByteArray()

    @Test fun theNewContentReplacesTheOldInEveryKindOfFolder() {
        for (folder in listOf(Folder(100), Folder(100, temps = false), Folder(100, renames = false))) {
            ReplaceFile.replace(folder, new)
            assertEquals(mapOf("a.js" to String(new)), folder.files)
        }
    }

    /** A full phone: the update fails, but the plugin that was there still works. */
    @Test fun aFailedWriteKeepsTheOldContent() {
        for (folder in listOf(Folder(12), Folder(12, temps = false), Folder(12, renames = false))) {
            assertThrows(IOException::class.java) { ReplaceFile.replace(folder, new) }
            assertEquals(mapOf("a.js" to "old text"), folder.files)
        }
    }
}
