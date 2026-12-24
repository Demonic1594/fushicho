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

    /** Android 14+ drops the result of an install that finishes after the manager was swiped away. */
    @Test fun apksThatAndroidInstalledMeanwhileAreFound() {
        val base = apk("base-487-lspatched.apk", 900, 1_000_000)
        val files = listOf(base, apk("split_config.en-487-lspatched.apk", 80, 1_001_000))
        val installed = File(tmp.newFolder("app"), "base.apk").apply { writeBytes(base.readBytes()) }
        assertTrue(ReadyApks.wereInstalled(files, installed, installedAt = 1_002_000))
        assertFalse("installed before these were written", ReadyApks.wereInstalled(files, installed, installedAt = 1_000_500))
        installed.writeBytes(ByteArray(900) { 1 })
        assertFalse("another build of the same size", ReadyApks.wereInstalled(files, installed, installedAt = 1_002_000))
        installed.writeBytes(ByteArray(901))
        assertFalse("another app", ReadyApks.wereInstalled(files, installed, installedAt = 1_002_000))
        assertFalse(ReadyApks.wereInstalled(files, File(tmp.root, "gone.apk"), installedAt = 1_002_000))
        assertFalse(ReadyApks.wereInstalled(files, null, installedAt = 1_002_000))
        assertFalse(ReadyApks.wereInstalled(emptyList(), installed, installedAt = 1_002_000))
    }
}
