package dev.fushicho.loader.diagnostics

import dev.fushicho.loader.Hooks
import dev.fushicho.loader.logic.AnalyticsUrl
import dev.fushicho.loader.logic.Logger
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Log-only check of which route Discord's analytics requests take, so the noTrack tweak can be
 * pointed at the right place. It never changes or blocks a request. It notes, per route, the
 * first few analytics URLs (host and path only) and how many it saw:
 *  - React Native's `NetworkingModule.sendRequest` (what JavaScript `fetch`/XMLHttpRequest use);
 *  - OkHttp's `OkHttpClient.newCall` (native code that talks HTTP directly), if its names survive
 *    in this Discord build.
 */
object NetworkProbe {
    private const val NETWORKING = "com.facebook.react.modules.network.NetworkingModule"
    private const val OKHTTP = "okhttp3.OkHttpClient"
    private const val LOG_FIRST = 3

    private val counts = ConcurrentHashMap<String, AtomicInteger>()

    fun install(classLoader: ClassLoader) {
        var hooked = 0
        val networking = Hooks.findClass(NETWORKING, classLoader)
        val send = networking?.declaredMethods?.firstOrNull {
            it.name == "sendRequest" && it.parameterTypes.size >= 2 && it.parameterTypes[1] == String::class.java
        }
        if (send != null && Hooks.before(send, "NetworkingModule.sendRequest (log only)") { p -> seen("react-native", p.args.getOrNull(1) as? String) }) hooked++
        else Logger.i("Network probe: NetworkingModule.sendRequest not found")

        val okhttp = Hooks.findClass(OKHTTP, classLoader)
        val newCall = okhttp?.declaredMethods?.firstOrNull { it.name == "newCall" && it.parameterTypes.size == 1 }
        if (newCall != null && Hooks.before(newCall, "OkHttpClient.newCall (log only)") { p -> seen("okhttp", urlOf(p.args.getOrNull(0))) }) hooked++
        else Logger.i("Network probe: OkHttpClient.newCall not found (names may be obfuscated)")

        Logger.i("Network probe: $hooked route(s) watched")
    }

    @Volatile
    private var urlMethod: java.lang.reflect.Method? = null

    private fun urlOf(request: Any?): String? = try {
        if (request == null) null
        else {
            val m = urlMethod?.takeIf { it.declaringClass.isInstance(request) }
                ?: request.javaClass.getMethod("url").also { urlMethod = it }
            m.invoke(request)?.toString()
        }
    } catch (_: Throwable) {
        null
    }

    private fun seen(route: String, url: String?) {
        if (url == null || !AnalyticsUrl.isAnalytics(url)) return
        val n = counts.getOrPut(route) { AtomicInteger() }.incrementAndGet()
        if (n <= LOG_FIRST || n == 10 || n == 100) Logger.i("Network probe: analytics request #$n via $route: ${AnalyticsUrl.describe(url)}")
    }
}
