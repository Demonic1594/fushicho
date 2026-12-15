package dev.fushicho.loader

import dev.fushicho.loader.io.AtomicFiles
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.CoreExtractor
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.SafeModePolicy
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class FilesTest {
    @get:Rule val tmp = TemporaryFolder()

    // --- AtomicFiles ---

    @Test fun atomicWriteCreatesParentsAndReplaces() {
        val target = File(tmp.root, "a/b/c.txt")
        AtomicFiles.writeText(target, "one")
        assertEquals("one", target.readText())
        AtomicFiles.writeText(target, "two")
        assertEquals("two", target.readText())
        assertEquals(listOf("c.txt"), target.parentFile.list()!!.toList()) // no temp files left
    }

    @Test fun atomicWriteRefusesFolders() {
        val dir = tmp.newFolder("d")
        assertThrows(IOException::class.java) { AtomicFiles.writeText(dir, "x") }
        val fileAsParent = tmp.newFile("f")
        assertThrows(IOException::class.java) { AtomicFiles.writeText(File(fileAsParent, "x"), "x") }
    }

    // --- ConfigStore ---

    private fun store() = ConfigStore(File(tmp.root, "home/config.json"))

    @Test fun missingConfigIsCreatedWithDefaults() {
        val s = store()
        val config = s.load()
        assertEquals(false, config["safeMode"])
        assertTrue(s.file.isFile)
        assertEquals(config, JsonValues.parseObject(s.file.readText()))
        assertFalse(s.corruptFile.exists())
    }

    @Test fun emptyConfigIsTreatedAsMissing() {
        val s = store()
        s.file.parentFile.mkdirs()
        s.file.writeText("  \n")
        assertEquals(false, s.load()["devCore"])
        assertFalse(s.corruptFile.exists())
    }

    @Test fun corruptedConfigIsBackedUpAndReset() {
        for (garbage in listOf("{\"safeMode\": tru", "[1,2]", "\u0000\u0001binary", "{\"a\":1} extra", "null")) {
            val s = store()
            s.file.parentFile.mkdirs()
            s.file.writeText(garbage)
            val config = s.load()
            assertEquals(garbage, false, config["safeMode"])
            assertEquals(garbage, garbage, s.corruptFile.readText())
            assertEquals(garbage, config, JsonValues.parseObject(s.file.readText()))
            s.corruptFile.delete()
        }
    }

    @Test fun unknownKeysSurviveLoadAndSave() {
        val s = store()
        s.file.parentFile.mkdirs()
        s.file.writeText("""{"safeMode":true,"custom":{"keep":[1,"x"]},"plugins":{"disabled":["p"],"settings":{"p":{"n":1}}}}""")
        val config = s.load()
        assertEquals(mapOf("keep" to listOf(1, "x")), config["custom"])
        config["safeMode"] = false
        s.save(config)
        val again = JsonValues.parseObject(s.file.readText())
        assertEquals(false, again["safeMode"])
        assertEquals(mapOf("keep" to listOf(1, "x")), again["custom"])
        assertEquals(mapOf("p" to mapOf("n" to 1)), (again["plugins"] as Map<*, *>)["settings"])
    }

    @Test fun saveNormalizes() {
        val s = store()
        val written = s.save(mapOf("safeMode" to "yes", "x" to 1))
        assertEquals(false, written["safeMode"])
        assertEquals(1, written["x"])
        assertEquals(written, JsonValues.parseObject(s.file.readText()))
    }

    @Test fun unicodeConfigRoundTrips() {
        val s = store()
        s.save(mapOf("plugins" to mapOf("settings" to mapOf("插件" to mapOf("text" to "héllo 🔥 ")))))
        val loaded = s.load()
        assertEquals(mapOf("text" to "héllo 🔥 "), ((loaded["plugins"] as Map<*, *>)["settings"] as Map<*, *>)["插件"])
    }

    @Test fun configThatIsAFolderFallsBackToDefaults() {
        val s = store()
        s.file.mkdirs()
        assertEquals(false, s.load()["safeMode"]) // can't read or write, but must not throw
    }

    // --- Boot counter / safe mode ---

    @Test fun counterParsing() {
        assertEquals(0, SafeModePolicy.parseCount(null))
        assertEquals(0, SafeModePolicy.parseCount(""))
        assertEquals(0, SafeModePolicy.parseCount("garbage"))
        assertEquals(0, SafeModePolicy.parseCount("-4"))
        assertEquals(0, SafeModePolicy.parseCount("99999999999999"))
        assertEquals(2, SafeModePolicy.parseCount(" 2\n"))
    }

    @Test fun policyDecisions() {
        assertEquals(SafeModePolicy.Decision(false, null, 1), SafeModePolicy.decide(false, 0))
        assertEquals(SafeModePolicy.Decision(false, null, 2), SafeModePolicy.decide(false, 1))
        assertEquals(SafeModePolicy.Decision(true, "crash-loop", 0), SafeModePolicy.decide(false, 2))
        assertEquals(SafeModePolicy.Decision(true, "crash-loop", 0), SafeModePolicy.decide(false, Int.MAX_VALUE))
        assertEquals(SafeModePolicy.Decision(true, "user", 0), SafeModePolicy.decide(true, 0))
        assertEquals(SafeModePolicy.Decision(true, "user", 0), SafeModePolicy.decide(true, 2))
    }

    @Test fun threeBootsWithoutOkTriggerSafeModeOnce() {
        val guard = BootGuard(File(tmp.root, "home/boot-count"))
        assertFalse(guard.onInject(false).safeMode) // boot 1 crashes
        assertFalse(guard.onInject(false).safeMode) // boot 2 crashes
        val third = guard.onInject(false)
        assertTrue(third.safeMode)
        assertEquals("crash-loop", third.reason)
        assertEquals(third, guard.lastDecision)
        assertEquals(0, guard.readCount())
        assertFalse(guard.onInject(false).safeMode) // counter was reset
    }

    @Test fun bootOkResetsTheCounter() {
        val guard = BootGuard(File(tmp.root, "boot-count"))
        guard.onInject(false)
        guard.onInject(false)
        guard.markOk()
        assertEquals(0, guard.readCount())
        assertFalse(guard.onInject(false).safeMode)
        assertFalse(guard.onInject(false).safeMode)
    }

    @Test fun garbageOrMissingCounterFileStartsFromZero() {
        val file = File(tmp.root, "boot-count")
        val guard = BootGuard(file)
        assertEquals(0, guard.readCount())
        file.writeText("not a number")
        assertEquals(SafeModePolicy.Decision(false, null, 1), guard.onInject(false))
        assertEquals("1", file.readText())
        file.delete()
        file.mkdirs() // a folder where the file should be: unreadable and unwritable
        assertEquals(SafeModePolicy.Decision(false, null, 1), guard.onInject(false))
    }

    @Test fun userSafeModeResetsTheCounter() {
        val guard = BootGuard(File(tmp.root, "boot-count"))
        guard.onInject(false)
        guard.onInject(false)
        assertEquals(SafeModePolicy.Decision(true, "user", 0), guard.onInject(true))
        assertEquals(0, guard.readCount())
    }

    // --- CoreExtractor ---

    private fun apkWith(name: String?, content: ByteArray): File {
        val apk = File(tmp.root, "module-${System.nanoTime()}.apk")
        ZipOutputStream(apk.outputStream()).use { zip ->
            zip.putNextEntry(ZipEntry("classes.dex")); zip.write(byteArrayOf(1, 2, 3)); zip.closeEntry()
            if (name != null) {
                zip.putNextEntry(ZipEntry(name)); zip.write(content); zip.closeEntry()
            }
        }
        return apk
    }

    @Test fun extractsAndRepairsTheCore() {
        val core = "console.log('core')".toByteArray()
        val apk = apkWith("assets/fushicho.js", core)
        val target = File(tmp.root, "home/fushicho.js")
        assertTrue(CoreExtractor.fromApk(apk, "assets/fushicho.js", target))
        assertArrayEquals(core, target.readBytes())

        // Up to date: not rewritten.
        target.setLastModified(1_000_000L)
        assertTrue(CoreExtractor.fromApk(apk, "assets/fushicho.js", target))
        assertEquals(1_000_000L, target.lastModified())

        // Same size but different content: repaired.
        target.writeText("console.log('XXXX')")
        assertTrue(CoreExtractor.fromApk(apk, "assets/fushicho.js", target))
        assertArrayEquals(core, target.readBytes())
    }

    @Test fun missingAssetIsReported() {
        val apk = apkWith(null, ByteArray(0))
        val target = File(tmp.root, "fushicho.js")
        assertFalse(CoreExtractor.fromApk(apk, "assets/fushicho.js", target))
        assertFalse(target.exists())
    }

    @Test fun extractsFromAStream() {
        val target = File(tmp.root, "fushicho.js")
        assertTrue(CoreExtractor.fromStream({ "abc".byteInputStream() }, target))
        assertEquals("abc", target.readText())
        assertFalse(CoreExtractor.fromStream({ null }, File(tmp.root, "other.js")))
        assertNull(File(tmp.root, "other.js").takeIf { it.exists() })
    }
}
