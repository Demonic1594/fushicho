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

class StorageAndChecksumTest {
    @get:Rule val tmp = TemporaryFolder()
    private val mib = 1024L * 1024

    @Test fun requiredSpace() {
        // 150 MB of APKs installed from the Play Store (no staging): 150 out + 150 session + 150 first start + margin.
        // PatchedSizeTest measures the output.
        assertEquals(450 * mib + Storage.MARGIN_BYTES, Storage.requiredBytes(150 * mib, 0))
        assertEquals(600 * mib + Storage.MARGIN_BYTES, Storage.requiredBytes(150 * mib, 150 * mib))
        // With an app name the base (100 MB) is written again, for a separate app every APK is.
        assertEquals(0, PostPatch.rewrittenBytes(null, null, 100 * mib, 150 * mib))
        assertEquals(650 * mib + Storage.MARGIN_BYTES,
            Storage.requiredBytes(150 * mib, 0, PostPatch.rewrittenBytes(null, "Name", 100 * mib, 150 * mib)))
        assertEquals(750 * mib + Storage.MARGIN_BYTES,
            Storage.requiredBytes(150 * mib, 0, PostPatch.rewrittenBytes("dev.fushicho.discord", "Name", 100 * mib, 150 * mib)))
    }

    @Test fun lowStorageMessage() {
        val need = Storage.requiredBytes(150 * mib, 0)
        assertNull(Storage.check(150 * mib, 0, need))
        val msg = Storage.check(150 * mib, 0, 100 * mib)!!
        assertTrue(msg, msg.startsWith("Not enough free storage"))
        assertTrue(msg, "650 MB" in msg && "100 MB" in msg && "Free up 550 MB" in msg)
        // A broken free-space reading (negative) is treated as 0, not as a crash.
        assertTrue(Storage.check(1, 0, -5)!!.contains("only 0 MB"))
    }

    /** Updating the loader starts from the originals inside the patched APKs, not from the patched files. */
    @Test fun sizeOfAPatchedApkIsThatOfItsOriginal() {
        val original = TestZips.apk(File(tmp.root, "original.apk"), extra = mapOf("lib/x.so" to ByteArray(50_000) { (it * 31).toByte() }))
        val patched = TestZips.patched(File(tmp.root, "base.apk"), original, mapOf(Fushicho.LOADER_PACKAGE to ByteArray(9000)))
        val legacy = TestZips.patched(File(tmp.root, "old.apk"), original, legacy = true)
        assertEquals(original.length(), ApkZip.originalSize(patched))
        assertEquals(original.length(), ApkZip.originalSize(legacy))
        assertEquals(original.length(), ApkZip.originalSize(original))
        val noZip = tmp.newFile("no.zip").apply { writeText("abc") }
        assertEquals(3L, ApkZip.originalSize(noZip))
    }

    /** "Patch again" while an earlier patched Discord waits: its files are deleted, so they count as free. */
    @Test fun filesOfAnEarlierRunCountAsFree() {
        val need = Storage.requiredBytes(150 * mib, 0)
        assertTrue(Storage.check(150 * mib, 0, need - 300 * mib) != null)
        assertNull(Storage.check(150 * mib, 0, need - 300 * mib, reclaimedBytes = 300 * mib))
    }

    @Test fun sha256KnownVectors() {
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", Checksums.sha256(ByteArray(0)))
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", Checksums.sha256("abc".toByteArray()))
    }

    @Test fun checksumMatching() {
        val f = tmp.newFile("x.jar").apply { writeText("abc") }
        val good = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        assertTrue(Checksums.matches(f, good))
        assertTrue(Checksums.matches(f, " ${good.uppercase()}\n"))
        assertFalse("wrong digest", Checksums.matches(f, good.replaceFirst('b', 'c')))
        assertFalse("truncated", Checksums.matches(f, good.dropLast(1)))
        assertFalse("not hex", Checksums.matches(f, "z".repeat(64)))
        assertFalse("empty", Checksums.matches(f, ""))
        assertFalse("missing file", Checksums.matches(File(tmp.root, "nope"), good))
    }
}
