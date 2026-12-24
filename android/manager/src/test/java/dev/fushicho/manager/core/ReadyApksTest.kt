// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ReadyApksTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun apk(name: String, size: Int, writtenAt: Long) =
        File(tmp.root, name).apply { writeBytes(ByteArray(size)); setLastModified(writtenAt) }

    @Test fun untouchedFilesAreReady() {
        val files = listOf(apk("base-487-lspatched.apk", 900, 1_000_000), apk("split_config.en-487-lspatched.apk", 80, 1_001_000))
        assertEquals(files, ReadyApks.unchanged(ReadyApks.describe(files)))
        val spaced = listOf(File(tmp.newFolder("a folder"), "base.apk").apply { writeText("x") })
        assertEquals(spaced, ReadyApks.unchanged(ReadyApks.describe(spaced)))
    }

    /** A second run was killed while it wrote the last APK: every file is there, but the set is broken. */
    @Test fun filesOfALaterUnfinishedRunAreNotReady() {
        val files = listOf(apk("base-487-lspatched.apk", 900, 1_000_000), apk("split_config.en-487-lspatched.apk", 80, 1_001_000))
        val saved = ReadyApks.describe(files)
        apk("base-487-lspatched.apk", 900, 5_000_000) // written again, same size
        assertNull(ReadyApks.unchanged(saved))
        apk("base-487-lspatched.apk", 900, 1_000_000)
        apk("split_config.en-487-lspatched.apk", 33, 1_001_000) // cut off
        assertNull(ReadyApks.unchanged(saved))
        files[1].delete()
        assertNull(ReadyApks.unchanged(saved))
    }

    @Test fun nothingSavedOrAnOlderFormatIsNotReady() {
        assertNull(ReadyApks.unchanged(null))
        assertNull(ReadyApks.unchanged(""))
        // Managers before this check saved only the paths.
        assertNull(ReadyApks.unchanged(apk("base.apk", 5, 1_000_000).path))
    }

    /** Restoring another key: Android would refuse the APKs signed before, or the wrong app would be uninstalled for them. */
    @Test fun apksOfAnotherKeyAreNotReady() {
        assertTrue(ReadyApks.sameKey("ab".repeat(32), "AB".repeat(32)))
        assertFalse(ReadyApks.sameKey("ab".repeat(32), "cd".repeat(32)))
        assertFalse(ReadyApks.sameKey("ab".repeat(32), null))
        assertFalse(ReadyApks.sameKey(null, "ab".repeat(32)))
        assertFalse(ReadyApks.sameKey(null, null))
    }
}
