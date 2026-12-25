package dev.fushicho.loader

import dev.fushicho.loader.bridge.AppHost
import dev.fushicho.loader.logic.RestartPlan
import dev.fushicho.loader.bridge.BridgeMethods
import dev.fushicho.loader.bridge.UpdateHost
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.logic.BridgeProtocol
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.LogSink
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.RecoveryLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.Files

class BridgeTest {
    @Test fun everyCallSaysThatTheCoreRuns() {
        bridge.handle(BridgeProtocol.Parsed.Call("bridge.info", emptyList()))
        assertEquals("the first call, long before boot.ok", 1, heard)
        bridge.handle(BridgeProtocol.Parsed.Call("no.such.method", emptyList()))
        // After a reload the new run's calls count too.
        assertEquals("also a call that fails", 2, heard)
    }

    @Test fun theCoreCanAskAboutUpdatesAndSwitchThem() {
        val calls = ArrayList<String>()
        val updates = object : UpdateHost {
            override fun state() = mapOf<String, Any?>("supported" to true, "checking" to ("check" in calls))
            override fun checkNow() { calls += "check" }
            override fun useBuiltIn() { calls += "back" }
        }
        val b = BridgeMethods(HomeFs(home), ConfigStore(File(home, "config.json")), boot, host(), updates)
        assertEquals(mapOf("supported" to true, "checking" to false), b.invoke("update.state", emptyList()))
        // It answers at once: the bridge's thread is React Native's, a download must not hold it.
        assertEquals(mapOf("supported" to true, "checking" to true), b.invoke("update.check", emptyList()))
        b.invoke("update.useBuiltIn", emptyList())
        assertEquals(listOf("check", "back"), calls)
        assertTrue(error("update.state", 1).startsWith("update.state expects"))
    }

    @get:Rule val tmp = TemporaryFolder()

    private lateinit var home: File
    private lateinit var outside: File
    private lateinit var boot: BootGuard
    private lateinit var bridge: BridgeMethods
    private var heard = 0
    private var restarts = 0
    private var restartFails = false
    private var lastIfCannotReopen: RestartPlan.IfCannotReopen? = null
    private var reloads = 0
    private var reloadFails = false

    @Before fun setUp() {
        home = tmp.newFolder("home")
        outside = tmp.newFile("secret.txt").apply { writeText("secret") }
        boot = BootGuard(File(home, "boot-count"))
        bridge = bridgeOver(ConfigStore(File(home, "config.json")))
    }

    private fun bridgeOver(store: ConfigStore) = BridgeMethods(HomeFs(home), store, boot, host(), onCall = { heard++ })

    private fun host(): AppHost {
        return object : AppHost {
            override fun versionName() = "300.0 - Stable"
            override fun versionCode() = 300000L
            override fun restart(ifCannotReopen: RestartPlan.IfCannotReopen): String {
                if (restartFails) throw IllegalStateException("no application context yet")
                restarts++
                lastIfCannotReopen = ifCannotReopen
                return RestartPlan.REOPENING
            }
            override fun reload(): String {
                if (reloadFails) throw IllegalStateException("React Native's reload was not found in this Discord version")
                reloads++
                return "ReactHost.reload"
            }
        }
    }

    /** Sends a request map the way React Native hands it over (numbers as Double). */
    private fun call(method: String, vararg args: Any?): Map<String, Any?> {
        val request = mapOf("fushicho" to mapOf("method" to method, "args" to args.toList()))
        val parsed = BridgeProtocol.parse(request) as BridgeProtocol.Parsed.Call
        return bridge.handle(parsed)
    }

    private fun result(method: String, vararg args: Any?): Any? {
        val response = call(method, *args)
        assertFalse("unexpected error: ${response["error"]}", response.containsKey("error"))
        return response["result"]
    }

    private fun error(method: String, vararg args: Any?): String {
        val response = call(method, *args)
        assertFalse("expected an error, got ${response["result"]}", response.containsKey("result"))
        return response["error"] as String
    }

    // --- protocol ---

    @Test fun parse() {
        assertTrue(BridgeProtocol.parse(null) === BridgeProtocol.Parsed.NotOurs)
        assertTrue(BridgeProtocol.parse(mapOf("blob" to mapOf("blobId" to "x"))) === BridgeProtocol.Parsed.NotOurs)
        assertTrue(BridgeProtocol.parse(mapOf("fushicho" to "x")) is BridgeProtocol.Parsed.Malformed)
        assertTrue(BridgeProtocol.parse(mapOf("fushicho" to mapOf("method" to 1))) is BridgeProtocol.Parsed.Malformed)
        assertTrue(BridgeProtocol.parse(mapOf("fushicho" to mapOf("method" to ""))) is BridgeProtocol.Parsed.Malformed)
        assertTrue(BridgeProtocol.parse(mapOf("fushicho" to mapOf("method" to "a", "args" to "x"))) is BridgeProtocol.Parsed.Malformed)
        assertTrue(BridgeProtocol.parse(mapOf("fushicho" to null)) is BridgeProtocol.Parsed.Malformed)
        val call = BridgeProtocol.parse(mapOf("fushicho" to mapOf("method" to "bridge.info"))) as BridgeProtocol.Parsed.Call
        assertEquals(emptyList<Any?>(), call.args)
    }

    @Test fun describeUnwrapsReflection() {
        val wrapped = java.lang.reflect.InvocationTargetException(IllegalStateException("inner"))
        assertEquals("inner", BridgeProtocol.describe(wrapped))
        assertEquals("NullPointerException", BridgeProtocol.describe(NullPointerException()))
    }

    // --- methods ---

    @Test fun bridgeInfo() {
        assertEquals(mapOf("version" to 1, "loaderVersion" to LoaderInfo.FULL_VERSION), result("bridge.info"))
    }

    @Test fun unknownMethodAndWrongArguments() {
        assertEquals("unknown method: fs.nope", error("fs.nope"))
        assertTrue(error("fs.read").startsWith("fs.read expects"))
        assertTrue(error("fs.write", "a.txt").startsWith("fs.write expects"))
        assertTrue(error("bridge.info", 1).startsWith("bridge.info expects"))
        assertEquals("path must be a string", error("fs.read", 5.0))
        assertEquals("text must be a string", error("fs.write", "a.txt", 5.0))
    }

    @Test fun fileRoundTrip() {
        assertNull(result("fs.read", "notes/a.txt"))
        assertEquals(false, result("fs.exists", "notes/a.txt"))
        assertEquals(true, result("fs.write", "notes/a.txt", "hello 🔥"))
        assertEquals("hello 🔥", result("fs.read", "notes/a.txt"))
        assertEquals(true, result("fs.exists", "notes/a.txt"))
        assertEquals(true, result("fs.exists", ""))
        assertEquals(listOf("a.txt"), result("fs.list", "notes"))
        assertEquals(true, result("fs.write", "notes/a.txt", ""))
        assertEquals("", result("fs.read", "notes/a.txt"))
        assertEquals(true, result("fs.delete", "notes/a.txt"))
        assertEquals(false, result("fs.delete", "notes/a.txt"))
        assertEquals(emptyList<String>(), result("fs.list", "notes"))
        assertEquals(emptyList<String>(), result("fs.list", "missing"))
    }

    @Test fun listIsSortedAndIncludesRoot() {
        result("fs.write", "plugins/b.js", "")
        result("fs.write", "plugins/a.js", "")
        result("fs.write", "plugins/C.js", "")
        assertEquals(listOf("C.js", "a.js", "b.js"), result("fs.list", "plugins"))
        assertTrue((result("fs.list", ".") as List<*>).contains("plugins"))
    }

    @Test fun deleteRemovesFoldersRecursively() {
        result("fs.write", "d/x/y.txt", "1")
        result("fs.write", "d/z.txt", "2")
        assertEquals(true, result("fs.delete", "d"))
        assertFalse(File(home, "d").exists())
        assertTrue(error("fs.delete", "").contains("empty"))
        assertTrue(home.isDirectory)
    }

    @Test fun traversalIsRejectedEverywhere() {
        for (path in listOf("../secret.txt", "/etc/passwd", "a/../../secret.txt", "..", "a\\..\\b")) {
            for (method in listOf("fs.read", "fs.exists", "fs.delete", "fs.list")) error(method, path)
            error("fs.write", path, "x")
        }
        assertEquals("secret", outside.readText())
    }

    @Test fun readingAFolderOrListingAFileFails() {
        result("fs.write", "f.txt", "x")
        File(home, "dir").mkdirs()
        assertTrue(error("fs.read", "dir").contains("folder"))
        assertTrue(error("fs.list", "f.txt").contains("not a folder"))
        assertTrue(error("fs.write", "dir", "x").contains("folder"))
        assertTrue(error("fs.write", "f.txt/child", "x").isNotEmpty())
    }

    @Test fun symlinksCannotLeaveHome() {
        val link = File(home, "escape").toPath()
        try {
            Files.createSymbolicLink(link, tmp.root.toPath())
            Files.createSymbolicLink(File(home, "secret-link").toPath(), outside.toPath())
        } catch (e: Exception) {
            assumeTrue("symlinks not supported here", false)
        }
        assertTrue(error("fs.read", "escape/secret.txt").contains("leaves"))
        assertTrue(error("fs.write", "escape/new.txt", "x").contains("leaves"))
        assertTrue(error("fs.list", "escape").contains("leaves"))
        assertTrue(error("fs.read", "secret-link").contains("leaves"))
        // Deleting the link removes the link, never the target.
        assertEquals(true, result("fs.delete", "secret-link"))
        assertEquals(true, result("fs.delete", "escape"))
        assertEquals("secret", outside.readText())
        assertTrue(tmp.root.isDirectory)
    }

    @Test fun config() {
        @Suppress("UNCHECKED_CAST")
        val config = result("config.get") as Map<String, Any?>
        assertEquals(false, config["safeMode"])
        val updated = config.toMutableMap()
        updated["safeMode"] = true
        updated["tweaks"] = mapOf("noTrack" to false)
        updated["mine"] = listOf(1.0, "x")
        assertEquals(true, result("config.set", updated))
        @Suppress("UNCHECKED_CAST")
        val again = result("config.get") as Map<String, Any?>
        assertEquals(true, again["safeMode"])
        assertEquals(mapOf("noTrack" to false), again["tweaks"])
        assertEquals(listOf(1, "x"), again["mine"])
        assertEquals("config.set expects an object", error("config.set", "nope"))
        assertEquals("config.set expects an object", error("config.set", null))
    }

    @Test fun configWritesAreRefusedWhileConfigJsonIsUnreadable() {
        val file = File(home, "config.json")
        val stored = """{"safeMode":true,"plugins":{"disabled":["p"],"settings":{}}}"""
        file.writeText(stored)
        var fail = true
        val store = ConfigStore(file) { if (fail) throw java.io.IOException("EIO") else it.readText() }
        store.load() // what the loader does before injecting
        val host = object : AppHost {
            override fun versionName() = null
            override fun versionCode() = null
            override fun restart(ifCannotReopen: RestartPlan.IfCannotReopen) = RestartPlan.REOPENING
            override fun reload() = "reloaded"
        }
        val b = BridgeMethods(HomeFs(home), store, boot, host)
        fun send(method: String, vararg args: Any?): Map<String, Any?> =
            b.handle(BridgeProtocol.parse(mapOf("fushicho" to mapOf("method" to method, "args" to args.toList()))) as BridgeProtocol.Parsed.Call)

        val defaults = mapOf("safeMode" to false, "devCore" to false, "tweaks" to emptyMap<String, Any?>())
        assertEquals(ConfigStore.UNREADABLE_MESSAGE, send("config.set", defaults)["error"])
        assertEquals(ConfigStore.UNREADABLE_MESSAGE, send("fs.write", "config.json", "{}")["error"])
        assertEquals(ConfigStore.UNREADABLE_MESSAGE, send("fs.write", "./config.json", "{}")["error"])
        assertEquals(ConfigStore.UNREADABLE_MESSAGE, send("fs.delete", "config.json")["error"])
        assertEquals(stored, file.readText())
        // Other files are not affected.
        assertEquals(true, send("fs.write", "other.json", "{}")["result"])

        // config.get that reads the file again gives the stored config and lifts the refusal.
        fail = false
        @Suppress("UNCHECKED_CAST")
        val read = send("config.get")["result"] as Map<String, Any?>
        assertEquals(true, read["safeMode"])
        assertEquals(true, send("config.set", read)["result"])
    }

    @Test fun bootOkAndAppInfo() {
        boot.onInject(false)
        boot.onInject(false)
        assertEquals(true, result("boot.ok"))
        assertEquals(0, boot.readCount())
        assertEquals(
            mapOf("versionName" to "300.0 - Stable", "versionCode" to 300000, "safeMode" to false, "safeModeReason" to null),
            result("app.info"),
        )
        boot.onInject(true)
        @Suppress("UNCHECKED_CAST")
        val info = result("app.info") as Map<String, Any?>
        assertEquals(true, info["safeMode"])
        assertEquals("user", info["safeModeReason"])
    }

    @Test fun logWriteGoesToTheLoaderLog() {
        val lines = mutableListOf<String>()
        val before = Logger.sink
        Logger.sink = LogSink { level, message, _ -> lines += "$level $message" }
        try {
            assertEquals(true, result("log.write", "12:00:00.000 I first\n\n12:00:00.001 W second"))
            assertEquals(true, result("log.write", "x".repeat(70_000)))
        } finally {
            Logger.sink = before
        }
        val core = lines.filter { it.startsWith("INFO core | ") }
        assertEquals("INFO core | 12:00:00.000 I first", core[0])
        assertEquals("INFO core | 12:00:00.001 W second", core[1])
        assertEquals(64_000, core[2].removePrefix("INFO core | ").length)
        assertEquals(3, core.size)
        assertTrue(lines.any { it.startsWith("INFO Bridge: first call from the core") })
        assertEquals("log.write needs text", error("log.write", 5))
    }

    @Test fun restart() {
        // A core from before reload existed sends no arguments: Discord closes even if it can't reopen.
        assertEquals("reopening", result("app.restart"))
        assertEquals(1, restarts)
        assertEquals(RestartPlan.IfCannotReopen.CLOSE, lastIfCannotReopen)
        assertEquals("reopening", result("app.restart", mapOf("ifCannotReopen" to "fail")))
        assertEquals(RestartPlan.IfCannotReopen.FAIL, lastIfCannotReopen)
        assertEquals("reopening", result("app.restart", mapOf("ifCannotReopen" to "close")))
        assertEquals(RestartPlan.IfCannotReopen.CLOSE, lastIfCannotReopen)
        assertEquals("ifCannotReopen must be \"fail\" or \"close\", got later", error("app.restart", mapOf("ifCannotReopen" to "later")))
        assertEquals("app.restart expects an object", error("app.restart", "now"))
        assertEquals(3, restarts)
        restartFails = true
        assertEquals("no application context yet", error("app.restart"))
    }

    @Test fun reload() {
        assertEquals("ReactHost.reload", result("app.reload"))
        assertEquals(1, reloads)
        assertEquals("app.reload expects no arguments, got 1", error("app.reload", 1))
        reloadFails = true
        assertEquals("React Native's reload was not found in this Discord version", error("app.reload"))
    }

    @Test fun homeThatDoesNotExistYet() {
        val fs = HomeFs(File(tmp.root, "not-yet/home"))
        assertFalse(fs.exists(""))
        assertEquals(emptyList<String>(), fs.list(""))
        assertNull(fs.readText("a.txt"))
        assertFalse(fs.delete("a.txt"))
        fs.writeText("a.txt", "x")
        assertEquals("x", fs.readText("a.txt"))
    }

    @Test fun oversizedWritesAreRefused() {
        val big = "x".repeat(HomeFs.MAX_FILE_BYTES + 1)
        assertTrue(error("fs.write", "big.txt", big).contains("larger"))
        assertFalse(File(home, "big.txt").exists())
    }

    // --- Changes the recovery makes while a core runs ---

    private fun stored() = JsonValues.parseObject(File(home, "config.json").readText())

    @Test fun aRunningCoreCannotUndoARecoveryChangeBeforeTheReload() {
        val store = ConfigStore(File(home, "config.json"))
        val methods = bridgeOver(store)
        val coreCopy = store.load() // what the running core holds: safe mode off
        store.change { RecoveryLogic.withSafeMode(it, true) }
        store.change { RecoveryLogic.withAllPluginsOff(it) }
        // Before the reload runs, a plugin saves a setting: the core writes its whole copy back.
        coreCopy["custom"] = "new"
        methods.invoke("config.set", listOf(coreCopy))
        assertEquals("safe mode asked for by the user is lost", true, stored()["safeMode"])
        assertEquals(true, (stored()["plugins"] as Map<*, *>)["turnOffAll"])
        assertEquals("the core's own change is kept", "new", stored()["custom"])
        // The reload hands the stored config to a new core, which may change it again.
        val fresh = store.loadForNewCore()
        assertEquals(true, fresh["safeMode"])
        methods.invoke("config.set", listOf(fresh + ("safeMode" to false)))
        assertEquals(false, stored()["safeMode"])
    }

    @Test fun aRecoveryChangeWithoutAReloadIsNotHeld() {
        val store = ConfigStore(File(home, "config.json"))
        store.change { RecoveryLogic.withSafeMode(it, true) }
        store.release() // no reload follows
        bridgeOver(store).invoke("config.set", listOf(mapOf("safeMode" to false)))
        assertEquals("the user turned it off in Discord", false, stored()["safeMode"])
    }

    @Test fun theLastRecoveryChangeCounts() {
        val store = ConfigStore(File(home, "config.json"))
        store.change { RecoveryLogic.withSafeMode(it, true) }
        store.change { RecoveryLogic.withSafeMode(it, false) }
        assertEquals(false, stored()["safeMode"])
        store.save(mapOf("safeMode" to true))
        assertEquals(false, stored()["safeMode"])
    }

    @Test fun aRecoveryChangeThatCouldNotBeSavedIsNotHeld() {
        var fail = true
        val file = File(home, "config.json").apply { writeText("""{"safeMode": false}""") }
        val store = ConfigStore(file) { if (fail) throw java.io.IOException("EIO") else it.readText() }
        try {
            store.change { RecoveryLogic.withSafeMode(it, true) }
            org.junit.Assert.fail("the file can't be read, so it must not be written")
        } catch (_: ConfigStore.UnreadableException) {
        }
        fail = false
        store.load()
        store.save(mapOf("custom" to 1))
        assertEquals(false, stored()["safeMode"])
    }
}
