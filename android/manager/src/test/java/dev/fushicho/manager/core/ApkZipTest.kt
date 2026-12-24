// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class ApkZipTest {
    /** A download that was cut off has no zip directory at its end. */
    @Test fun aCutOffDownloadIsNamedAsThat() {
        val whole = TestZips.apk(tmp.newFile("whole.apk"), extra = mapOf("lib/x.so" to ByteArray(20_000)))
        assertEquals(null, ApkZip.problem("whole.apk", ApkZip.kind(whole)))
        val cut = tmp.newFile("cut.apk").apply { writeBytes(whole.readBytes().let { it.copyOf(it.size / 2) }) }
        val text = ApkZip.problem("cut.apk", ApkZip.kind(cut))!!
        assertTrue(text, "cut off" in text && "download it again" in text)
        assertTrue("without any APK" in ApkZip.problem("x.zip", ZipKind.OTHER_ZIP)!!)
        assertTrue("not both" in ApkZip.problem("x.apks", ZipKind.BUNDLE)!!)
    }

    @get:Rule val tmp = TemporaryFolder()

    @Test fun kinds() {
        val apk = TestZips.apk(tmp.newFile("a.apk"))
        val bundle = TestZips.write(tmp.newFile("d.apks"), mapOf("base.apk" to byteArrayOf(1), "toc.pb" to byteArrayOf(2)))
        val other = TestZips.write(tmp.newFile("o.zip"), mapOf("readme.txt" to byteArrayOf(1)))
        val text = tmp.newFile("t.apk").apply { writeText("not a zip") }
        val empty = tmp.newFile("e.apk")
        assertEquals(ZipKind.APK, ApkZip.kind(apk))
        assertEquals(ZipKind.BUNDLE, ApkZip.kind(bundle))
        assertEquals(ZipKind.OTHER_ZIP, ApkZip.kind(other))
        assertEquals(ZipKind.NOT_ZIP, ApkZip.kind(text))
        assertEquals(ZipKind.NOT_ZIP, ApkZip.kind(empty))
        assertEquals(ZipKind.NOT_ZIP, ApkZip.kind(File(tmp.root, "missing.apk")))
    }

    @Test fun dexDetection() {
        assertTrue(ApkZip.hasDex(TestZips.apk(tmp.newFile("b.apk"), withDex = true)))
        assertFalse(ApkZip.hasDex(TestZips.apk(tmp.newFile("s.apk"), withDex = false)))
        assertFalse(ApkZip.hasDex(tmp.newFile("broken.apk").apply { writeText("x") }))
    }

    @Test fun officialApkIsNotPatched() {
        val apk = TestZips.apk(tmp.newFile("base.apk"))
        assertFalse(ApkZip.isLSPatched(apk))
        assertEquals(emptyList<String>(), ApkZip.embeddedModules(apk))
        val e = runCatching { ApkZip.extractOriginal(apk, File(tmp.root, "o.apk")) }.exceptionOrNull()
        assertTrue(e is IOException)
    }

    @Test fun patchedApkRoundTrip() {
        val original = TestZips.apk(tmp.newFile("orig.apk"))
        val loader = "loader-bytes".toByteArray()
        val patched = TestZips.patched(tmp.newFile("base-487-lspatched.apk"), original,
            mapOf(Fushicho.LOADER_PACKAGE to loader, "other.mod" to byteArrayOf(9)))
        assertTrue(ApkZip.isLSPatched(patched))
        assertEquals(listOf(Fushicho.LOADER_PACKAGE, "other.mod"), ApkZip.embeddedModules(patched))

        val out = File(tmp.root, "recovered/base.apk")
        ApkZip.extractOriginal(patched, out)
        assertArrayEquals(original.readBytes(), out.readBytes())
        assertFalse(File(out.path + ".part").exists())

        val mod = File(tmp.root, "loader.apk")
        assertTrue(ApkZip.extractModule(patched, Fushicho.LOADER_PACKAGE, mod))
        assertArrayEquals(loader, mod.readBytes())
        assertFalse(ApkZip.extractModule(patched, "not.there", File(tmp.root, "x.apk")))
    }

    /** A loader inside a patched Discord and the same loader inside the manager have the same id. */
    @Test fun entryIdNamesAFilesContent() {
        val a = TestZips.write(tmp.newFile("a.apk"), linkedMapOf("x/loader.apk" to byteArrayOf(1, 2, 3), "other" to byteArrayOf(9)))
        val b = TestZips.write(tmp.newFile("b.apk"), linkedMapOf("assets/fushicho-loader.apk" to byteArrayOf(1, 2, 3)))
        val c = TestZips.write(tmp.newFile("c.apk"), linkedMapOf("x/loader.apk" to byteArrayOf(1, 2, 4)))
        val id = ApkZip.entryId(a, "x/loader.apk")
        assertEquals("3-55bc801d", id)
        assertEquals(id, ApkZip.entryId(b, "assets/fushicho-loader.apk"))
        assertFalse(id == ApkZip.entryId(c, "x/loader.apk"))
        assertNull(ApkZip.entryId(a, "not.there"))
        assertNull(ApkZip.entryId(File(tmp.root, "missing.apk"), "x"))
        assertNull(ApkZip.entryId(tmp.newFile("empty.apk"), "x"))
    }

    @Test fun legacyOriginalName() {
        val original = TestZips.apk(tmp.newFile("orig.apk"))
        val patched = TestZips.patched(tmp.newFile("p.apk"), original, legacy = true)
        assertTrue(ApkZip.isLSPatched(patched))
        val out = File(tmp.root, "o.apk")
        ApkZip.extractOriginal(patched, out)
        assertArrayEquals(original.readBytes(), out.readBytes())
    }

    @Test fun extractOriginalReplacesExistingFile() {
        val original = TestZips.apk(tmp.newFile("orig.apk"))
        val patched = TestZips.patched(tmp.newFile("p.apk"), original)
        val out = tmp.newFile("o.apk").apply { writeText("old") }
        ApkZip.extractOriginal(patched, out)
        assertArrayEquals(original.readBytes(), out.readBytes())
    }

    @Test(expected = IllegalArgumentException::class)
    fun extractModuleRejectsTraversal() {
        ApkZip.extractModule(tmp.newFile("p.apk"), "../evil", File(tmp.root, "x"))
    }

    @Test fun bundleExtractionIsFlatAndSafe() {
        val bundle = TestZips.write(tmp.newFile("discord.apkm"), linkedMapOf(
            "base.apk" to byteArrayOf(1),
            "split_config.arm64_v8a.apk" to byteArrayOf(2),
            "../../escape.apk" to byteArrayOf(3),
            "nested/dir/base.apk" to byteArrayOf(4),
            "info.json" to byteArrayOf(5),
        ))
        val dest = File(tmp.root, "out")
        val files = ApkZip.extractBundle(bundle, dest)
        assertEquals(4, files.size)
        assertTrue(files.all { it.parentFile.canonicalFile == dest.canonicalFile })
        assertEquals(setOf("base.apk", "base_2.apk", "escape.apk", "split_config.arm64_v8a.apk"), files.map { it.name }.toSet())
        assertFalse(File(tmp.root, "escape.apk").exists())
    }
}
