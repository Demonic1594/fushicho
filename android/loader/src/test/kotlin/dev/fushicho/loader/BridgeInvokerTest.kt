package dev.fushicho.loader

import dev.fushicho.loader.bridge.AppHost
import dev.fushicho.loader.logic.RestartPlan
import dev.fushicho.loader.bridge.BridgeInvoker
import dev.fushicho.loader.bridge.BridgeMethods
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.FontFiles
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.logic.InjectionTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** Stand-ins with the same reflective surface as React Native's ReadableMap / Promise / Arguments. */
interface FakeReadableMap {
    fun hasKey(name: String): Boolean
    fun toHashMap(): HashMap<String, Any?>
}

class FakeMap(private val content: Map<String, Any?>) : FakeReadableMap {
    override fun hasKey(name: String) = content.containsKey(name)
    override fun toHashMap() = HashMap(content)
}

class FakePromise {
    val resolved = mutableListOf<Any?>()
    fun resolve(value: Any?) {
        resolved += value
    }
}

/** Wraps the map so tests can see that makeNativeMap was used, and rejects what RN would reject. */
class NativeMapMarker(val map: Map<String, Any?>)

object FakeArguments {
    @JvmStatic
    fun makeNativeMap(objects: Map<String, Any?>?): NativeMapMarker {
        fun check(v: Any?) {
            when (v) {
                null, is Boolean, is Int, is Double, is String -> Unit
                is Map<*, *> -> v.forEach { (k, x) -> require(k is String); check(x) }
                is List<*> -> v.forEach(::check)
                else -> throw IllegalArgumentException("Could not convert ${v.javaClass}")
            }
        }
        objects?.values?.forEach(::check)
        return NativeMapMarker(objects.orEmpty())
    }
}

class BridgeInvokerTest {
    companion object {
        fun methods(home: File, fonts: FontFiles): BridgeMethods {
            val host = object : AppHost {
                override fun versionName(): String? = null
                override fun versionCode(): Long? = null
                override fun restart(ifCannotReopen: RestartPlan.IfCannotReopen) = ""
                override fun reload() = ""
            }
            return BridgeMethods(HomeFs(home), ConfigStore(File(home, "config.json")), BootGuard(File(home, "boot-count")), host, fonts = fonts)
        }
    }

    @get:Rule val tmp = TemporaryFolder()
    private lateinit var invoker: BridgeInvoker

    @Before fun setUp() {
        val home = tmp.newFolder("home")
        val host = object : AppHost {
            override fun versionName() = "1"
            override fun versionCode() = 1L
            override fun restart(ifCannotReopen: RestartPlan.IfCannotReopen) = RestartPlan.REOPENING
            override fun reload() = "reloaded"
        }
        val methods = BridgeMethods(HomeFs(home), ConfigStore(File(home, "config.json")), BootGuard(File(home, "boot-count")), host)
        invoker = BridgeInvoker(FakeReadableMap::class.java, FakePromise::class.java, FakeArguments::class.java, methods)
    }

    private fun send(map: Map<String, Any?>): Pair<Boolean, FakePromise> {
        val promise = FakePromise()
        return invoker.handle(FakeMap(map), promise) to promise
    }

    @Test fun otherCallsAreLeftToReactNative() {
        val (handled, promise) = send(mapOf("blobId" to "abc", "offset" to 0.0, "size" to 10.0))
        assertFalse(handled)
        assertTrue(promise.resolved.isEmpty())
        assertFalse(invoker.handle(null, FakePromise()))
    }

    @Test fun callsAreAnsweredThroughMakeNativeMap() {
        val (handled, promise) = send(mapOf("fushicho" to mapOf("method" to "fs.write", "args" to listOf("a.txt", "hi"))))
        assertTrue(handled)
        assertEquals(mapOf("result" to true), (promise.resolved.single() as NativeMapMarker).map)

        val (_, read) = send(mapOf("fushicho" to mapOf("method" to "fs.read", "args" to listOf("a.txt"))))
        assertEquals(mapOf("result" to "hi"), (read.resolved.single() as NativeMapMarker).map)
    }

    @Test fun nestedResultsAreConvertible() {
        val (_, promise) = send(mapOf("fushicho" to mapOf("method" to "config.get")))
        @Suppress("UNCHECKED_CAST")
        val config = (promise.resolved.single() as NativeMapMarker).map["result"] as Map<String, Any?>
        assertEquals(false, config["safeMode"])
    }

    @Test fun longValuesAreNormalizedBeforeConversion() {
        // app.info returns versionCode as a Long; RN's makeNativeMap only takes Int/Double.
        val (_, promise) = send(mapOf("fushicho" to mapOf("method" to "app.info")))
        val result = (promise.resolved.single() as NativeMapMarker).map["result"] as Map<*, *>
        assertEquals(1, result["versionCode"])
    }

    @Test fun malformedCallsResolveWithAnError() {
        for (bad in listOf<Any?>("x", null, mapOf("method" to 1), mapOf("method" to "fs.read", "args" to "nope"))) {
            val (handled, promise) = send(mapOf("fushicho" to bad))
            assertTrue(handled)
            assertTrue((promise.resolved.single() as NativeMapMarker).map.containsKey("error"))
        }
    }

    @Test fun failingMethodsResolveWithAnError() {
        val (_, promise) = send(mapOf("fushicho" to mapOf("method" to "fs.read", "args" to listOf("../../etc/passwd"))))
        val error = (promise.resolved.single() as NativeMapMarker).map["error"] as String
        assertTrue(error, error.contains(".."))
    }

    @Test fun missingPromiseDoesNotThrow() {
        assertTrue(invoker.handle(FakeMap(mapOf("fushicho" to mapOf("method" to "bridge.info"))), null))
    }

    // --- InjectionTracker ---

    class ReactInstanceLike {
        inner class Delegate // Kotlin/Java compile this with a this$0 field
        fun newDelegate() = Delegate()
    }

    @Test fun oncePerReactInstance() {
        val tracker = InjectionTracker()
        val first = ReactInstanceLike()
        val d1 = first.newDelegate()
        val d2 = first.newDelegate()
        assertSame(first, InjectionTracker.instanceKey(d1))
        assertTrue(tracker.claim(d1))
        assertFalse(tracker.claim(d2)) // new delegate, same instance
        val second = ReactInstanceLike()
        assertTrue(tracker.claim(second.newDelegate())) // reloaded instance gets the scripts again
    }

    @Test fun objectsWithoutOuterInstanceAreTheirOwnKey() {
        val tracker = InjectionTracker()
        val catalyst = Any()
        assertSame(catalyst, InjectionTracker.instanceKey(catalyst))
        assertTrue(tracker.claim(catalyst))
        assertFalse(tracker.claim(catalyst))
        assertNotSame(catalyst, Any())
        assertTrue(tracker.claim(Any()))
    }
}
