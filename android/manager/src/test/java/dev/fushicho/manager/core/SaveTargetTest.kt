// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException

class SaveTargetTest {
    private class Doc(var content: ByteArray?, val failAfter: Int = Int.MAX_VALUE) : SaveTarget {
        override fun isEmpty() = content?.isEmpty() == true
        override fun write(bytes: ByteArray) {
            content = bytes.copyOf(minOf(failAfter, bytes.size))
            if (bytes.size > failAfter) throw IOException("disk full")
        }
        override fun delete() { content = null }
    }

    private val oldBackup = "the only backup".toByteArray()

    /** The user picked an existing backup to overwrite, then cancelled at the password. */
    @Test fun cancellingKeepsAFileThatWasAlreadyThere() {
        val existing = Doc(oldBackup)
        SaveTarget.discard(existing)
        assertArrayEquals(oldBackup, existing.content)
        val created = Doc(ByteArray(0))
        SaveTarget.discard(created)
        assertNull(created.content)
    }

    @Test fun aFailureBeforeWritingLeavesTheOldFileAsItWas() {
        val existing = Doc(oldBackup)
        assertThrows(IOException::class.java) { SaveTarget.save(existing) { throw IOException("key can't be read") } }
        assertArrayEquals(oldBackup, existing.content)
    }

    @Test fun aFailedNewFileIsRemoved() {
        val created = Doc(ByteArray(0), failAfter = 3)
        assertThrows(IOException::class.java) { SaveTarget.save(created) { oldBackup } }
        assertNull(created.content)
    }

    @Test fun savesNewAndExistingFiles() {
        for (doc in listOf(Doc(ByteArray(0)), Doc("old".toByteArray()))) {
            SaveTarget.save(doc) { oldBackup }
            assertArrayEquals(oldBackup, doc.content)
        }
    }
}
