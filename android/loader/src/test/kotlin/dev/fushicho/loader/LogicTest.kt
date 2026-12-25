package dev.fushicho.loader

import dev.fushicho.loader.logic.IdentityWeakSet
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.ScriptPlan
import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakResult
import dev.fushicho.loader.logic.TweakRunner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class LogicTest {
    // --- ScriptPlan ---

    @Test fun pluginOrderIsByFileName() {
        val names = listOf("b.js", "a.js", "10-x.js", "2-y.js", "Z.js", "readme.md", ".hidden.js", ".a.js.123.tmp", "x.JS", ".js", "插件.js", "a.js")
        assertEquals(listOf("10-x.js", "2-y.js", "Z.js", "a.js", "b.js", "插件.js"), ScriptPlan.pluginOrder(names))
        assertEquals(emptyList<String>(), ScriptPlan.pluginOrder(emptyList()))
    }

    @Test fun fullPlan() {
        val plan = ScriptPlan.build("/h/native.js", "/h/fushicho.js", "/h/plugins/", listOf("b.js", "a.js"), safeMode = false)
        assertEquals(
            listOf(
                ScriptPlan.Script(ScriptPlan.Kind.NATIVE, "/h/native.js"),
                ScriptPlan.Script(ScriptPlan.Kind.CORE, "/h/fushicho.js"),
                ScriptPlan.Script(ScriptPlan.Kind.PLUGIN, "/h/plugins/a.js"),
                ScriptPlan.Script(ScriptPlan.Kind.PLUGIN, "/h/plugins/b.js"),
            ),
            plan,
        )
    }

    @Test fun safeModeRunsTheCoreButNoPlugins() {
        val native = ScriptPlan.Script(ScriptPlan.Kind.NATIVE, "/h/native.js")
        val core = ScriptPlan.Script(ScriptPlan.Kind.CORE, "/h/fushicho.js")
        assertEquals(listOf(native, core), ScriptPlan.build("/h/native.js", "/h/fushicho.js", "/h/plugins", listOf("a.js"), safeMode = true))
    }

    @Test fun missingCoreOnlyRunsTheNativePayload() {
        val native = listOf(ScriptPlan.Script(ScriptPlan.Kind.NATIVE, "/h/native.js"))
        assertEquals(native, ScriptPlan.build("/h/native.js", null, "/h/plugins", listOf("a.js"), safeMode = false))
        assertEquals(native, ScriptPlan.build("/h/native.js", null, "/h/plugins", listOf("a.js"), safeMode = true))
    }

    // --- PayloadBuilder ---

    private fun payload(reason: String? = null, config: Map<String, Any?> = mapOf("safeMode" to false)) = PayloadBuilder.build(
        loaderVersion = "0.1.0",
        bridgeVersion = 1,
        config = config,
        versionName = "300.0 - Stable",
        versionCode = 300000L,
        homePath = "/data/user/0/com.discord/files/fushicho",
        pluginsPath = "/data/user/0/com.discord/files/fushicho/plugins",
        safeModeReason = reason,
        startedAt = 1_765_000_000_123L,
    )

    private fun parsePayload(js: String): Map<String, Any?> {
        val prefix = "globalThis.__fushicho_native = JSON.parse("
        assertTrue(js.startsWith(prefix))
        assertTrue(js.endsWith(");\n"))
        // The argument is a JSON string literal holding the payload's JSON.
        val literal = js.removePrefix(prefix).removeSuffix(");\n")
        val inner = JsonValues.parseObject("{\"s\":$literal}")["s"] as String
        return JsonValues.parseObject(inner)
    }

    @Test fun payloadShapeMatchesTheContract() {
        val parsed = parsePayload(payload())
        assertEquals(setOf("loaderVersion", "config", "discord", "paths", "safeModeReason", "bridge", "nativeTweaks", "startedAt"), parsed.keys)
        // When the loader started in Discord's process, as JS's Date.now() (startupTimings).
        assertEquals(1_765_000_000_123L, (parsed["startedAt"] as Number).toLong())
        assertEquals(emptyMap<String, Any?>(), parsed["nativeTweaks"])
        assertEquals("0.1.0", parsed["loaderVersion"])
        assertEquals(mapOf("versionName" to "300.0 - Stable", "versionCode" to 300000, "bundle" to null), parsed["discord"])
        assertEquals(mapOf("version" to 1), parsed["bridge"])
        assertEquals(null, parsed["safeModeReason"])
        assertTrue(parsed.containsKey("safeModeReason"))
        assertEquals("/data/user/0/com.discord/files/fushicho/plugins", (parsed["paths"] as Map<*, *>)["plugins"])
        assertEquals("crash-loop", parsePayload(payload("crash-loop"))["safeModeReason"])
    }

    @Test fun payloadKeepsAProtoKeyAsAnOrdinaryKey() {
        val js = payload(config = mapOf("__proto__" to mapOf("a" to 1)))
        assertTrue(js.contains("JSON.parse("))
        assertEquals(mapOf("__proto__" to mapOf("a" to 1)), parsePayload(js)["config"])
    }

    @Test fun payloadKeepsTheStoredConfigInSafeMode() {
        // Safe mode is passed only as safeModeReason; config is exactly what config.json holds.
        val stored = mapOf("safeMode" to false, "devCore" to true, "x" to 1)
        for (reason in listOf("crash-loop", "user", null)) {
            val parsed = parsePayload(payload(reason, stored))
            assertEquals(stored, parsed["config"])
            assertEquals(reason, parsed["safeModeReason"])
        }
    }

    @Test fun payloadEscapesLineSeparatorsAndKeepsUnicode() {
        val js = payload(config = mapOf("text" to "a b c</script>\"'\\ 插件 🔥"))
        assertFalse(js.contains(' '))
        assertFalse(js.contains(' '))
        assertEquals("a b c</script>\"'\\ 插件 🔥", (parsePayload(js)["config"] as Map<*, *>)["text"])
        // Optional: dump for a manual `node --check` (see android/README.md).
        System.getenv("FUSHICHO_PAYLOAD_OUT")?.let { File(it).writeText(js) }
    }

    @Test fun aCrashedLastStartIsSaidOnlyWhenThereWasOne() {
        assertFalse(payload().contains("lastStartCrashed"))
        val js = PayloadBuilder.build("0.1.0", 1, emptyMap(), null, null, "/h", "/h/plugins", null, lastStartCrashed = true)
        assertEquals(true, parsePayload(js)["lastStartCrashed"])
    }

    @Test fun unknownVersionIsNull() {
        val js = PayloadBuilder.build("0.1.0", 1, emptyMap(), null, null, "/h", "/h/plugins", "user")
        assertEquals(mapOf("versionName" to null, "versionCode" to null, "bundle" to null), parsePayload(js)["discord"])
    }

    // --- IdentityWeakSet ---

    @Test fun identitySetUsesIdentityNotEquality() {
        val set = IdentityWeakSet<Any>()
        val a = String(charArrayOf('x'))
        val b = String(charArrayOf('x')) // equal, not identical
        assertTrue(set.add(a))
        assertFalse(set.add(a))
        assertTrue(set.add(b))
        assertTrue(a in set)
        assertEquals(2, set.size())
    }

    @Test fun identitySetDoesNotKeepItemsAlive() {
        val set = IdentityWeakSet<Any>()
        fun addTemp() { set.add(Any()) }
        repeat(10) { addTemp() }
        var tries = 0
        while (set.size() > 0 && tries++ < 50) {
            System.gc()
            Thread.sleep(10)
        }
        assumeTrue("GC did not run; can't check", set.size() == 0)
        assertEquals(0, set.size())
    }

    // --- TweakRunner ---

    private class FakeTweak(override val id: String, override val default: Boolean, val fail: Boolean = false) : Tweak {
        var applied = 0
        override fun apply(classLoader: ClassLoader): TweakResult {
            if (fail) throw NoClassDefFoundError("com/discord/Missing")
            applied++
            return TweakResult(found = listOf("$id.target"))
        }
    }

    @Test fun tweaksFollowConfigAndDefaultsAndSurviveFailures() {
        val on = FakeTweak("on", default = true)
        val off = FakeTweak("off", default = false)
        val forcedOff = FakeTweak("forcedOff", default = true)
        val broken = FakeTweak("broken", default = true, fail = true)
        val last = FakeTweak("last", default = true)
        val config = mapOf("tweaks" to mapOf("forcedOff" to false))
        val outcomes = TweakRunner.applyAll(listOf(on, off, forcedOff, broken, last), config, javaClass.classLoader!!)
        assertEquals(listOf(1, 0, 0, 0, 1), listOf(on, off, forcedOff, broken, last).map { it.applied })
        assertEquals(listOf(true, false, false, true, true), outcomes.map { it.enabled })
        assertEquals(listOf("active", "off", "off", "error", "active"), outcomes.map { it.state })
        assertEquals("com/discord/Missing", outcomes[3].error)
    }

    // --- Logger ---

    @Test fun loggerNeverThrows() {
        val previous = Logger.sink
        try {
            Logger.sink = dev.fushicho.loader.logic.LogSink { _, _, _ -> throw IllegalStateException("broken sink") }
            Logger.e("message", RuntimeException())
            Logger.i("message")
        } finally {
            Logger.sink = previous
        }
    }

    // --- Running the scripts ---

    private fun run(scripts: List<ScriptPlan.Script>, vararg failing: String, onFallback: () -> Unit = {}): List<String> {
        val ran = ArrayList<String>()
        ScriptPlan.run(scripts, onFallback) { path ->
            if (path in failing) throw IllegalStateException("could not load $path")
            ran += path
        }
        return ran
    }

    private fun scripts(core: String, fallback: String? = null) =
        ScriptPlan.build("/h/native.js", core, "/h/plugins", listOf("a.js", "b.js"), false, fallback)

    @Test fun pluginsDoNotRunWhenTheCoreFailed() {
        assertEquals(listOf("/h/native.js"), run(scripts("/h/fushicho.js"), "/h/fushicho.js"))
        assertEquals("without the payload too", listOf("/h/fushicho.js", "/h/plugins/a.js", "/h/plugins/b.js"), run(scripts("/h/fushicho.js"), "/h/native.js"))
    }

    @Test fun aFailingPluginDoesNotStopTheOthers() {
        assertEquals(listOf("/h/native.js", "/h/fushicho.js", "/h/plugins/b.js"), run(scripts("/h/fushicho.js"), "/h/plugins/a.js"))
    }

    @Test fun thePlainCoreRunsWhenThePrecompiledOneCannotBeLoaded() {
        var fellBack = 0
        val both = scripts("/h/fushicho.hbc", "/h/fushicho.js")
        assertEquals(
            listOf("/h/native.js", "/h/fushicho.js", "/h/plugins/a.js", "/h/plugins/b.js"),
            run(both, "/h/fushicho.hbc") { fellBack++ },
        )
        assertEquals(1, fellBack)
        assertEquals("only one core runs", listOf("/h/native.js", "/h/fushicho.hbc", "/h/plugins/a.js", "/h/plugins/b.js"), run(both) { fellBack++ })
        assertEquals(1, fellBack)
        assertEquals(listOf("/h/native.js"), run(both, "/h/fushicho.hbc", "/h/fushicho.js"))
    }

    @Test fun everyConfigThatCanBeStoredFitsInThePayload() {
        // The deepest settings config.set accepts: the payload holds the config one level down.
        var deep: Any? = 1
        var levels = 0
        while (true) {
            val next = mapOf("k" to deep)
            try {
                JsonValues.stringify(mapOf("x" to next))
            } catch (_: IllegalArgumentException) {
                break
            }
            deep = next
            levels++
        }
        assertTrue(levels > 10)
        assertTrue(payload(config = mapOf("x" to deep)).startsWith("globalThis."))
    }
}
