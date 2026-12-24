package dev.fushicho.loader

import dev.fushicho.loader.io.AtomicFiles
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.CoreExtractor
import dev.fushicho.loader.io.CounterFile
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.io.NativeStartGuard
import dev.fushicho.loader.io.PlainCore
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

    @Test fun readErrorGivesDefaultsWithoutOverwritingTheFile() {
        val file = File(tmp.root, "home/config.json")
        file.parentFile.mkdirs()
        val stored = """{"safeMode":true,"custom":1}"""
        file.writeText(stored)
        val failing = ConfigStore(file) { throw IOException("EIO") }
        assertFalse(failing.unreadable)
        val config = failing.load()
        // The payload gets the defaults (the stored safeMode is unknown), but the store is
        // marked unreadable, which makes the boot safe mode "config-unreadable" (see below).
        assertEquals(false, config["safeMode"])
        assertNull(config["custom"])
        assertTrue(failing.unreadable)
        assertEquals(stored, file.readText()) // untouched
        assertFalse(failing.corruptFile.exists())
        // Saving the defaults (what the core would send back) is refused; the file is kept.
        assertThrows(ConfigStore.UnreadableException::class.java) { failing.save(config) }
        assertThrows(ConfigStore.UnreadableException::class.java) { failing.save(mapOf("safeMode" to false)) }
        assertEquals(stored, file.readText())
        // Once reading works again, the stored config is still there.
        assertEquals(true, ConfigStore(file).load()["safeMode"])
    }

    @Test fun unreadableIsClearedOnlyByALaterSuccessfulLoad() {
        val file = File(tmp.root, "home/config.json")
        file.parentFile.mkdirs()
        file.writeText("""{"safeMode":true}""")
        var fail = true
        val s = ConfigStore(file) { if (fail) throw IOException("EIO") else it.readText() }
        s.load()
        assertTrue(s.unreadable)
        fail = false
        // The file is readable again, but whoever got the defaults still must not save them.
        assertThrows(ConfigStore.UnreadableException::class.java) { s.save(mapOf("safeMode" to false)) }
        assertEquals("""{"safeMode":true}""", file.readText())
        assertEquals(true, s.load()["safeMode"]) // a successful read clears the flag
        assertFalse(s.unreadable)
        s.save(mapOf("safeMode" to false))
        assertEquals(false, JsonValues.parseObject(file.readText())["safeMode"])
    }

    @Test fun missingOrCorruptedConfigIsNotUnreadable() {
        val s = store()
        s.load()
        assertFalse(s.unreadable)
        s.file.writeText("{broken")
        s.load()
        assertFalse(s.unreadable)
        s.save(mapOf("safeMode" to true)) // saving works
    }

    @Test fun configThatIsAFolderFallsBackToDefaults() {
        val s = store()
        s.file.mkdirs()
        assertEquals(false, s.load()["safeMode"]) // can't read or write, but must not throw
    }

    // --- Native tweaks' start guard ---

    @Test fun nativeStartGuardCountsOnlyStartsThatDiedBeforeConfirming() {
        val file = File(tmp.root, "home/native-pending")
        val counter = CounterFile(file)
        // Two starts that died soon after applying the tweaks (never confirmed)...
        assertNull(NativeStartGuard(counter).begin(0))
        assertEquals(1, counter.read())
        assertNull(NativeStartGuard(counter).begin(0))
        assertEquals(2, counter.read())
        // ...so the third skips them (not counted), and confirming it lets the next one try again.
        val third = NativeStartGuard(counter)
        assertTrue(third.begin(0)!!.startsWith("skipped for this start"))
        assertEquals(2, counter.read())
        assertTrue(third.confirm())
        assertEquals(0, counter.read())
        assertFalse("confirmed once per start", third.confirm())
        // A start that survived (bundle loaded, or still running after the delay) never adds up,
        // also when it is a background start that never loads the bundle.
        repeat(5) {
            val g = NativeStartGuard(counter)
            assertNull(g.begin(0))
            assertTrue(g.confirm())
        }
        assertEquals(0, counter.read())
        // A crash-loop start skips them without counting.
        assertTrue(NativeStartGuard(counter).begin(2)!!.contains("did not finish starting"))
        assertEquals(0, counter.read())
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
        // A start that cannot send boot.ok leaves the counter alone and never triggers crash-loop
        // safe mode, but user safe mode is still honoured.
        assertEquals(SafeModePolicy.Decision(false, null, 0), SafeModePolicy.decide(false, 0, countable = false))
        assertEquals(SafeModePolicy.Decision(false, null, 2), SafeModePolicy.decide(false, 2, countable = false))
        assertEquals(SafeModePolicy.Decision(true, "user", 0), SafeModePolicy.decide(true, 2, countable = false))
        // An unreadable config.json: safe mode for this boot, counter reset, whether countable or not.
        assertEquals(SafeModePolicy.Decision(true, "config-unreadable", 0), SafeModePolicy.decide(false, 1, configUnreadable = true))
        assertEquals(SafeModePolicy.Decision(true, "config-unreadable", 0), SafeModePolicy.decide(false, 2, countable = false, configUnreadable = true))
    }

    @Test fun unreadableConfigStartsInSafeModeForThatBootOnly() {
        val home = File(tmp.root, "home")
        val file = File(home, "config.json")
        home.mkdirs()
        file.writeText("""{"safeMode":false,"plugins":{"disabled":["p"]}}""")
        var fail = true
        val store = ConfigStore(file) { if (fail) throw IOException("EIO") else it.readText() }
        val guard = BootGuard(File(home, "boot-count"))
        guard.onInject(false)
        val config = store.load()
        val decision = guard.onInject(config["safeMode"] == true, configUnreadable = store.unreadable)
        assertEquals(SafeModePolicy.Decision(true, "config-unreadable", 0), decision)
        assertEquals(decision, guard.lastDecision)
        assertEquals(0, guard.readCount())
        // Next boot, the file reads fine: normal start, and config.json was never changed.
        fail = false
        val next = store.load()
        assertEquals(SafeModePolicy.Decision(false, null, 1), guard.onInject(next["safeMode"] == true, configUnreadable = store.unreadable))
        assertEquals(listOf("p"), (next["plugins"] as Map<*, *>)["disabled"])
    }

    @Test fun onlyConfirmableStartsCount() {
        assertTrue(SafeModePolicy.countsTowardCrashLoop(true, null, "/h/fushicho.js"))
        assertTrue(SafeModePolicy.countsTowardCrashLoop(true, "/h/dev/fushicho.js", null))
        assertFalse(SafeModePolicy.countsTowardCrashLoop(false, "/h/dev/fushicho.js", "/h/fushicho.js"))
        assertFalse(SafeModePolicy.countsTowardCrashLoop(true, null, null))
    }

    @Test fun coreChoice() {
        assertEquals("/dev.js", SafeModePolicy.chooseCore("/dev.js", "/core.js", safeMode = false))
        assertEquals("/core.js", SafeModePolicy.chooseCore("/dev.js", "/core.js", safeMode = true))
        assertEquals("/core.js", SafeModePolicy.chooseCore(null, "/core.js", safeMode = false))
        assertNull(SafeModePolicy.chooseCore("/dev.js", null, safeMode = true))
        assertNull(SafeModePolicy.chooseCore(null, null, safeMode = false))
    }

    @Test fun startsWithoutBridgeOrCoreNeverReachSafeMode() {
        val file = File(tmp.root, "home/boot-count")
        val guard = BootGuard(file)
        repeat(10) { assertEquals(SafeModePolicy.Decision(false, null, 0), guard.onInject(false, countable = false)) }
        assertEquals(0, guard.readCount())
        // Earlier unconfirmed starts are kept, not reset, by an uncountable one.
        guard.onInject(false)
        guard.onInject(false)
        assertFalse(guard.onInject(false, countable = false).safeMode)
        assertEquals(2, guard.readCount())
        assertTrue(guard.onInject(false).safeMode)
        // User safe mode still applies.
        assertEquals(SafeModePolicy.Decision(true, "user", 0), guard.onInject(true, countable = false))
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

    // --- Leftovers of writes that were cut short ---

    @Test fun halfWrittenFilesOfAKilledProcessAreRemoved() {
        val home = tmp.newFolder("sweep")
        val start = 1_765_000_000_000
        fun file(path: String, age: Long) = File(home, path).apply { parentFile!!.mkdirs(); writeText("x"); setLastModified(start - age) }
        val old = listOf(file(".config.json.1234567.tmp", 60_000), file("plugins/.vd-a.js.99.tmp", 60_000), file("vendetta/files/.b.7.tmp", 60_000))
        val kept = listOf(
            file("config.json", 60_000), file("plugins/a.js", 60_000), file("plugins/.hidden.js", 60_000), file("vendetta/files/note.tmp", 60_000),
            file("vendetta/files/.mine.tmp", 60_000), // not one of the loader's names
            file(".native.js.42.tmp", -10), // being written by this process
        )
        val outside = file("../elsewhere/.x.1.tmp", 60_000)
        java.nio.file.Files.createSymbolicLink(File(home, "link").toPath(), outside.parentFile!!.toPath())

        assertEquals(3, AtomicFiles.sweep(home, before = start))
        old.forEach { assertFalse(it.name, it.exists()) }
        (kept + outside).forEach { assertTrue(it.path, it.exists()) }
        assertEquals("nothing left to do", 0, AtomicFiles.sweep(home, before = start))
        assertEquals(0, AtomicFiles.sweep(File(home, "missing"), before = start))
    }

    @Test fun aCorruptedConfigIsKeptByteForByte() {
        val s = store()
        s.file.parentFile!!.mkdirs()
        val damaged = "{\"custom\": \"".toByteArray() + byteArrayOf(0xFF.toByte(), 0xC3.toByte(), 0x28, 0x80.toByte())
        s.file.writeBytes(damaged)
        s.load()
        org.junit.Assert.assertArrayEquals(damaged, s.corruptFile.readBytes())
        // A second one replaces the first copy.
        s.file.writeText("[2]")
        s.load()
        assertEquals("[2]", s.corruptFile.readText())
    }

    @Test fun thePlainCoreIsReadOnlyWhenItRuns() {
        val target = File(tmp.root, "home/fushicho.js")
        val core = PlainCore(apkWith("assets/fushicho.js", "the core".toByteArray()), "assets/fushicho.js", target) { null }
        assertEquals("extracted when it is missing", target.absolutePath, core.find())
        assertEquals("the core", target.readText())
        target.writeText("older") // another size: a new loader, or a write that was cut short
        core.find()
        assertEquals("the core", target.readText())
        target.writeText("THE CORE") // damaged
        assertEquals(target.absolutePath, core.find())
        assertEquals("a start on the precompiled core doesn't read it", "THE CORE", target.readText())
        assertEquals(target.absolutePath, core.verify())
        assertEquals("repaired before it runs", "the core", target.readText())
    }

    @Test fun thePlainCoreWithoutAnApkComesFromTheResource() {
        val target = File(tmp.root, "home/fushicho.js")
        assertNull(PlainCore(null, "assets/fushicho.js", target) { null }.find())
        assertEquals(target.absolutePath, PlainCore(null, "assets/fushicho.js", target) { "res".byteInputStream() }.find())
        assertEquals("res", target.readText())
        // Nothing to extract from any more: what is there is better than nothing.
        assertEquals(target.absolutePath, PlainCore(File(tmp.root, "gone.apk"), "assets/fushicho.js", target) { null }.verify())
    }

    @Test fun onlyFilesThatMustSurviveAPowerCutWaitForTheDisk() {
        for (path in listOf("logs/core.log", "vendetta/start-guard.json", "vendetta/metro-cache.json")) assertFalse(path, HomeFs.needsSync(path))
        for (path in listOf("config.json", "plugins/lib-a.js", "plugins/vd-b.js", "vendetta/storage/b.json", "vendetta/files/logs/x", "vendetta/mmkv/c.json", "crashes.json", "logs")) {
            assertTrue(path, HomeFs.needsSync(path))
        }
        // The names are the core's own (core/src/compat): a rename there must show here.
        val core = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "core/src/compat") }.first { it.isDirectory }
        assertTrue(File(core, "startGuard.ts").readText().contains("START_GUARD_FILE = \"vendetta/start-guard.json\""))
        assertTrue(File(core, "index.ts").readText().contains("METRO_CACHE_FILE = \"vendetta/metro-cache.json\""))
    }
}
