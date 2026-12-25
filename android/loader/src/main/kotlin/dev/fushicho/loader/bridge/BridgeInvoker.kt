package dev.fushicho.loader.bridge

import dev.fushicho.loader.logic.BridgeProtocol
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.Logger
import java.lang.reflect.Method

/**
 * The reflective half of the bridge: reads a React Native `ReadableMap`, runs the call and
 * resolves the `Promise` with a native map built by `Arguments.makeNativeMap(Map)`.
 * React Native types are only touched through reflection, so this class has no RN dependency.
 */
class BridgeInvoker(
    readableMapClass: Class<*>,
    promiseClass: Class<*>,
    argumentsClass: Class<*>,
    private val methods: BridgeMethods,
    /** Runs a call that takes long ([BridgeMethods.isSlow]) off React Native's thread. */
    private val background: (() -> Unit) -> Unit = { job -> Thread(job, "fushicho-bridge").apply { isDaemon = true }.start() },
) {
    private val hasKey: Method = readableMapClass.getMethod("hasKey", String::class.java)
    private val toHashMap: Method = readableMapClass.getMethod("toHashMap")
    private val resolve: Method = promiseClass.getMethod("resolve", Any::class.java)

    // Public and @JvmStatic in every RN version (makeNativeObject is private in newer ones).
    private val makeNativeMap: Method = argumentsClass.getMethod("makeNativeMap", Map::class.java)

    /**
     * Returns false when the map is not a Fushicho call (the original method must run).
     * Returns true when the call was handled and the promise resolved; the original must not run.
     */
    fun handle(map: Any?, promise: Any?): Boolean {
        if (!isOurs(map)) return false
        val request = map!!
        if (isSlow(request)) background { resolve(promise, respond(request)) } else resolve(promise, respond(request))
        return true
    }

    private fun isSlow(map: Any): Boolean = try {
        @Suppress("UNCHECKED_CAST")
        val call = (toHashMap.invoke(map) as Map<String, Any?>)[BridgeProtocol.KEY] as? Map<*, *>
        methods.isSlow(call?.get("method"))
    } catch (_: Throwable) {
        false // respond() says what is wrong with it
    }

    /** True when [map] is a ReadableMap with a `fushicho` key. */
    fun isOurs(map: Any?): Boolean = map != null && hasKey.invoke(map, BridgeProtocol.KEY) == true

    private fun respond(map: Any): Map<String, Any?> = try {
        @Suppress("UNCHECKED_CAST")
        val request = toHashMap.invoke(map) as Map<String, Any?>
        when (val parsed = BridgeProtocol.parse(request)) {
            is BridgeProtocol.Parsed.Call -> methods.handle(parsed)
            is BridgeProtocol.Parsed.Malformed -> BridgeProtocol.error(parsed.message)
            BridgeProtocol.Parsed.NotOurs -> BridgeProtocol.error("missing '${BridgeProtocol.KEY}' call")
        }
    } catch (t: Throwable) {
        Logger.w("Bridge request failed", t)
        BridgeProtocol.error(BridgeProtocol.describe(t))
    }

    private fun resolve(promise: Any?, response: Map<String, Any?>) {
        if (promise == null) {
            Logger.w("Bridge call without a promise; result dropped")
            return
        }
        val nativeMap = try {
            makeNativeMap.invoke(null, JsonValues.toPlain(response))
        } catch (t: Throwable) {
            Logger.w("Could not convert a bridge result", t)
            makeNativeMap.invoke(null, BridgeProtocol.error("could not convert the result"))
        }
        resolve.invoke(promise, nativeMap)
    }
}
