package dev.fushicho.loader

import dev.fushicho.loader.logic.HookTargets
import dev.fushicho.loader.logic.HookTargets.SafeReturn
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.NativeTweakGuard
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakResult
import dev.fushicho.loader.logic.TweakRunner
import dev.fushicho.loader.logic.TweakRunner.Outcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// Stand-ins for SDK classes: an abstract public API class and an implementation, as AppsFlyer ships.
abstract class FakeSdk {
    abstract fun start(context: String)
    abstract fun init(key: String): FakeSdk
    fun logEvent(name: String, values: Map<String, Any?>) { require(name.isNotEmpty() && values.size >= 0) }
    fun getUid(): String = "uid"
    fun sessionCount(): Long = 1L
    fun isStopped(): Boolean = true
}

class FakeSdkImpl : FakeSdk() {
    override fun start(context: String) { require(context.isNotEmpty()) }
    fun start(context: String, key: String) { require(context.isNotEmpty() && key.isNotEmpty()) }
    override fun init(key: String): FakeSdk = this
    fun unrelated(): Int = 3
}

object FakeStaticSdk {
    @JvmStatic fun onCreate(config: String) { require(config.isNotEmpty()) }
    @JvmStatic fun trackEvent(event: String) { require(event.isNotEmpty()) }
    @JvmStatic fun self(): FakeStaticSdk = this
    @JvmStatic fun count(): Int = 2
    fun instanceCall() {}
}

class NativeTweaksTest {
    private fun outcome(id: String, enabled: Boolean = true, found: List<String> = emptyList(), missing: List<String> = emptyList(), note: String? = null, error: String? = null) =
        Outcome(id, enabled, if (error == null && enabled) TweakResult(found, missing, note) else null, error)

    // --- states ---

    @Test fun stateFollowsFoundMissingAndErrors() {
        assertEquals("off", TweakReport.state(false, TweakResult(listOf("a")), null))
        assertEquals("off", TweakReport.state(false, null, "boom"))
        assertEquals("error", TweakReport.state(true, null, "boom"))
        assertEquals("error", TweakReport.state(true, TweakResult(listOf("a")), "boom"))
        assertEquals("error", TweakReport.state(true, null, null))
        assertEquals("not found", TweakReport.state(true, TweakResult(), null))
        assertEquals("not found", TweakReport.state(true, TweakResult(missing = listOf("a")), null))
        assertEquals("partial", TweakReport.state(true, TweakResult(listOf("a"), listOf("b")), null))
        assertEquals("active", TweakReport.state(true, TweakResult(listOf("a"), note = "x"), null))
    }

    @Test fun noteCombinesErrorAndOwnNote() {
        assertNull(TweakReport.note(null, null))
        assertNull(TweakReport.note(TweakResult(note = " "), ""))
        assertEquals("own", TweakReport.note(TweakResult(note = "own"), null))
        assertEquals("err", TweakReport.note(null, "err"))
        assertEquals("err; own", TweakReport.note(TweakResult(note = "own"), "err"))
    }

    @Test fun labelsGroupRepeatedNames() {
        assertEquals(listOf("AppsFlyerLib.start ×3", "AppsFlyerLib.init"), TweakReport.labels("AppsFlyerLib", listOf("start", "init", "start", "start")))
        assertEquals(emptyList<String>(), TweakReport.labels("X", emptyList()))
    }

    // --- payload ---

    private fun parsePayload(js: String): Map<String, Any?> {
        val prefix = "globalThis.__fushicho_native = JSON.parse("
        assertTrue(js.startsWith(prefix))
        val literal = js.removePrefix(prefix).removeSuffix(");\n")
        val inner = JsonValues.parseObject("{\"s\":$literal}")["s"] as String
        return JsonValues.parseObject(inner)
    }

    private fun build(nativeTweaks: Map<String, Any?>) = PayloadBuilder.build(
        loaderVersion = "0.2.0", bridgeVersion = 1, config = mapOf("safeMode" to false),
        versionName = "357.17", versionCode = 357017L, homePath = "/h", pluginsPath = "/h/plugins",
        safeModeReason = null, nativeTweaks = nativeTweaks,
    )

    @Test fun payloadCarriesNativeTweaksByIdWithExactFields() {
        val outcomes = listOf(
            outcome("blockCrashReporting", found = listOf("SentryInitProvider.onCreate", "Sentry.init ×2"), missing = listOf("CrashReporting.isDisabled"), note = "renamed"),
            outcome("blockAttribution", found = listOf("AppsFlyerLib.getInstance")),
            outcome("sleepy", enabled = false),
            outcome("broken", error = "NoClassDefFoundError"),
            outcome("absent"),
        )
        val parsed = parsePayload(build(TweakReport.payload(outcomes)))
        @Suppress("UNCHECKED_CAST")
        val native = parsed["nativeTweaks"] as Map<String, Any?>
        // Key order is not kept by every org.json (the JS side must not rely on it).
        assertEquals(setOf("blockCrashReporting", "blockAttribution", "sleepy", "broken", "absent"), native.keys)
        assertEquals(
            mapOf("state" to "partial", "found" to listOf("SentryInitProvider.onCreate", "Sentry.init ×2"), "missing" to listOf("CrashReporting.isDisabled"), "note" to "renamed"),
            native["blockCrashReporting"],
        )
        assertEquals(mapOf("state" to "active", "found" to listOf("AppsFlyerLib.getInstance"), "missing" to emptyList<String>(), "note" to null), native["blockAttribution"])
        assertEquals(mapOf("state" to "off", "found" to emptyList<String>(), "missing" to emptyList<String>(), "note" to null), native["sleepy"])
        assertEquals(mapOf("state" to "error", "found" to emptyList<String>(), "missing" to emptyList<String>(), "note" to "NoClassDefFoundError"), native["broken"])
        assertEquals("not found", (native["absent"] as Map<*, *>)["state"])
        // Every entry has exactly these keys, null note included.
        native.values.forEach { assertEquals(setOf("state", "found", "missing", "note"), (it as Map<*, *>).keys) }
    }

    @Test fun offTweakHidesItsResult() {
        val o = Outcome("x", false, TweakResult(listOf("a"), listOf("b"), "n"), null)
        assertEquals(mapOf("state" to "off", "found" to emptyList<String>(), "missing" to emptyList<String>(), "note" to null), TweakReport.payload(listOf(o))["x"])
    }

    @Test fun payloadEscapesNotesAndNames() {
        val nasty = "quote \" backslash \\ newline \n tab \t sep \u2028\u2029 </script> é 插件"
        val js = build(TweakReport.payload(listOf(outcome("t\"\\</script>", found = listOf(nasty), missing = listOf("m\u2028"), note = nasty))))
        assertTrue(!js.contains('\u2028') && !js.contains('\u2029'))
        assertTrue(js.lines().size == 2 && js.endsWith(");\n"))
        @Suppress("UNCHECKED_CAST")
        val entry = (parsePayload(js)["nativeTweaks"] as Map<String, Any?>)["t\"\\</script>"] as Map<String, Any?>
        assertEquals(listOf(nasty), entry["found"])
        assertEquals(listOf("m\u2028"), entry["missing"])
        assertEquals(nasty, entry["note"])
        assertEquals("partial", entry["state"])
    }

    // --- log lines ---

    @Test fun summaryLine() {
        assertEquals(
            "native tweaks: blockCrashReporting=partial blockAttribution=active x=off y=error z=not found",
            TweakReport.summary(listOf(
                outcome("blockCrashReporting", found = listOf("a"), missing = listOf("b")),
                outcome("blockAttribution", found = listOf("a")),
                outcome("x", enabled = false),
                outcome("y", error = "boom"),
                outcome("z"),
            )),
        )
        assertEquals("native tweaks: none", TweakReport.summary(emptyList()))
    }

    @Test fun detailLine() {
        assertEquals(
            "Tweak blockAttribution: partial (AppsFlyerLib.getInstance, Adjust.onCreate; missing: AppsFlyerLib.start) - n",
            TweakReport.detail(outcome("blockAttribution", found = listOf("AppsFlyerLib.getInstance", "Adjust.onCreate"), missing = listOf("AppsFlyerLib.start"), note = "n")),
        )
        assertEquals("Tweak x: off", TweakReport.detail(outcome("x", enabled = false)))
        assertEquals("Tweak y: error - boom", TweakReport.detail(outcome("y", error = "boom")))
        assertEquals("Tweak z: not found - AppsFlyer not in this Discord", TweakReport.detail(outcome("z", note = "AppsFlyer not in this Discord")))
    }

    // --- runner ---

    private class LateTweak(override val id: String, override val default: Boolean = true, val failCurrent: Boolean = false) : Tweak {
        var later = emptyList<String>()
        override fun apply(classLoader: ClassLoader) = TweakResult(found = listOf("early"))
        override fun current(applied: TweakResult): TweakResult {
            check(!failCurrent) { "nope" }
            return applied.copy(found = applied.found + later)
        }
    }

    @Test fun disabledTweakIsOffAndNotApplied() {
        val t = LateTweak("t")
        val outcomes = TweakRunner.applyAll(listOf(t), mapOf("tweaks" to mapOf("t" to false)), javaClass.classLoader!!)
        assertEquals(listOf(Outcome("t", false, null, null)), outcomes)
        assertEquals("off", outcomes[0].state)
        // A default-off tweak with no config entry is off too.
        assertEquals("off", TweakRunner.applyAll(listOf(LateTweak("u", default = false)), emptyMap(), javaClass.classLoader!!)[0].state)
    }

    @Test fun skipReasonMakesEnabledTweaksErrorsWithoutApplying() {
        val outcomes = TweakRunner.applyAll(listOf(LateTweak("a"), LateTweak("b")), mapOf("tweaks" to mapOf("b" to false)), javaClass.classLoader!!, skipReason = "skipped")
        assertEquals(listOf("error", "off"), outcomes.map { it.state })
        assertNull(outcomes[0].result)
        assertEquals("skipped", TweakReport.payload(outcomes).let { (it["a"] as Map<*, *>)["note"] })
    }

    @Test fun refreshPicksUpLateHooksAndSurvivesFailures() {
        val late = LateTweak("late")
        val broken = LateTweak("broken", failCurrent = true)
        val off = LateTweak("off")
        val outcomes = TweakRunner.applyAll(listOf(late, broken, off), mapOf("tweaks" to mapOf("off" to false)), javaClass.classLoader!!)
        late.later = listOf("AppsFlyerLib.start ×2")
        val refreshed = TweakRunner.refresh(listOf(late, broken, off), outcomes)
        assertEquals(listOf("early", "AppsFlyerLib.start ×2"), refreshed[0].result!!.found)
        assertEquals(outcomes[1], refreshed[1])
        assertEquals(outcomes[2], refreshed[2])
    }

    // --- safe return values ---

    @Test fun safeReturnValuesMatchTheReturnType() {
        val d = FakeSdkImpl::class.java
        assertEquals(SafeReturn.Value(null), HookTargets.safeReturn(Void.TYPE, d, isStatic = false))
        assertEquals(SafeReturn.Value(null), HookTargets.safeReturn(Void::class.java, d, isStatic = true))
        assertEquals(SafeReturn.Value(false), HookTargets.safeReturn(java.lang.Boolean.TYPE, d, isStatic = true))
        assertEquals(SafeReturn.Value(true), HookTargets.safeReturn(java.lang.Boolean.TYPE, d, isStatic = true, booleanValue = true))
        // The boxed value must be exactly the primitive's type, or the hook would throw.
        val zeros = mapOf<Class<*>, Any>(
            Integer.TYPE to 0, java.lang.Long.TYPE to 0L, java.lang.Short.TYPE to 0.toShort(), java.lang.Byte.TYPE to 0.toByte(),
            java.lang.Float.TYPE to 0f, java.lang.Double.TYPE to 0.0, Character.TYPE to '\u0000',
        )
        for ((type, zero) in zeros) {
            val v = (HookTargets.safeReturn(type, d, isStatic = false) as SafeReturn.Value).value!!
            assertEquals(zero, v)
            assertEquals(zero.javaClass, v.javaClass)
        }
    }

    @Test fun builderCallsReturnTheReceiverAndOtherObjectsAreNotBlockable() {
        assertSame(SafeReturn.Receiver, HookTargets.safeReturn(FakeSdk::class.java, FakeSdkImpl::class.java, isStatic = false))
        assertSame(SafeReturn.Receiver, HookTargets.safeReturn(FakeSdkImpl::class.java, FakeSdkImpl::class.java, isStatic = false))
        assertNull(HookTargets.safeReturn(FakeSdk::class.java, FakeSdkImpl::class.java, isStatic = true))
        assertNull(HookTargets.safeReturn(FakeSdkImpl::class.java, FakeSdk::class.java, isStatic = false))
        assertNull(HookTargets.safeReturn(Any::class.java, FakeSdkImpl::class.java, isStatic = false))
        assertNull(HookTargets.safeReturn(String::class.java, FakeSdkImpl::class.java, isStatic = false))
        assertNull(HookTargets.safeReturn(java.lang.Boolean::class.java, FakeSdkImpl::class.java, isStatic = false))
    }

    @Test fun selectionSkipsAbstractAndUnsafeMethods() {
        val names = setOf("start", "init", "logEvent", "getUid", "sessionCount", "isStopped")
        val base = HookTargets.select(FakeSdk::class.java.declaredMethods, names)
        assertEquals(listOf("isStopped", "logEvent", "sessionCount"), base.targets.map { it.method.name }.sorted())
        assertEquals(listOf("getUid"), base.unsafe.map { it.name })
        assertEquals(SafeReturn.Value(0L), base.targets.first { it.method.name == "sessionCount" }.safeReturn)

        val impl = HookTargets.select(FakeSdkImpl::class.java.declaredMethods, names)
        assertEquals(listOf("init", "start", "start"), impl.targets.map { it.method.name }.sorted())
        assertSame(SafeReturn.Receiver, impl.targets.first { it.method.name == "init" }.safeReturn)
        assertTrue(impl.unsafe.isEmpty())
    }

    @Test fun staticOnlySelection() {
        val sel = HookTargets.select(FakeStaticSdk::class.java.declaredMethods, setOf("onCreate", "trackEvent", "self", "count", "instanceCall"), staticOnly = true)
        assertEquals(listOf("count", "onCreate", "trackEvent"), sel.targets.map { it.method.name })
        assertEquals(listOf("self"), sel.unsafe.map { it.name })
        assertTrue(sel.targets.all { it.safeReturn is SafeReturn.Value })
    }

    @Test fun signaturesKeepTypesAndModifiers() {
        val m = FakeSdkImpl::class.java.getDeclaredMethod("start", String::class.java, String::class.java)
        assertEquals("public final void start(java.lang.String, java.lang.String)", HookTargets.signature(m))
        val s = FakeStaticSdk::class.java.getDeclaredMethod("count")
        assertEquals("public static final int count()", HookTargets.signature(s))
        val all = HookTargets.signatures(FakeSdk::class.java.declaredMethods)
        assertEquals(all.sorted(), all)
        assertTrue(all.contains("public abstract void start(java.lang.String)"))
        assertTrue(all.contains("public final void logEvent(java.lang.String, java.util.Map<java.lang.String, ?>)") ||
            all.contains("public final void logEvent(java.lang.String, java.util.Map)"))
    }

    // --- guard ---

    @Test fun guardSkipsAfterFailedStarts() {
        assertNull(NativeTweakGuard.skipReason(0, 0))
        assertNull(NativeTweakGuard.skipReason(1, 1))
        assertTrue(NativeTweakGuard.skipReason(2, 0)!!.startsWith("skipped for this start"))
        assertTrue(NativeTweakGuard.skipReason(0, 2)!!.contains("did not finish starting"))
    }
}
