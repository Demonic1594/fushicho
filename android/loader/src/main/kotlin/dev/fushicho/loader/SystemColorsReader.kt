package dev.fushicho.loader

import android.content.res.Resources
import android.os.Build
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.SystemColors

/**
 * Reads Android's Material You palettes once per process for the payload's `syscolors`
 * (Vendetta-format theme plugins read them). Null, with one log line, before Android 12 or on any
 * failure; the payload then leaves the field out.
 */
object SystemColorsReader {
    @Volatile
    private var done = false

    @Volatile
    private var cached: Map<String, List<String>>? = null

    fun get(): Map<String, List<String>>? {
        if (done) return cached
        synchronized(this) {
            if (done) return cached
            val result = read()
            // No application yet (only very early in a start): try again when native.js is next written.
            if (result !== NO_CONTEXT) {
                cached = result.value
                done = true
            }
            return result.value
        }
    }

    private class Result(val value: Map<String, List<String>>?)

    private val NO_CONTEXT = Result(null)

    private fun read(): Result {
        val sdk = Build.VERSION.SDK_INT
        if (sdk < SystemColors.MIN_SDK) {
            Logger.i("System colours: not available before Android 12 (API $sdk); syscolors left out")
            return Result(null)
        }
        val context = DiscordInfo.application()
        if (context == null) {
            Logger.w("System colours: no application context yet; syscolors left out for now")
            return NO_CONTEXT
        }
        return try {
            // Names resolve in the framework's own table; values come from the app's resources,
            // which carry the wallpaper-based overlay.
            val system = Resources.getSystem()
            val res = context.resources
            val colors = SystemColors.read { palette, tone ->
                val name = SystemColors.resourceName(palette, tone)
                val id = system.getIdentifier(name, "color", "android")
                if (id == 0) throw Resources.NotFoundException("android:color/$name")
                res.getColor(id, null)
            }
            check(SystemColors.isValid(colors)) { "unexpected shape" }
            Logger.i("System colours: ${colors.size} palettes x ${SystemColors.TONES.size} tones (accent1 500 = ${colors["accent1"]?.get(7)})")
            Result(colors)
        } catch (t: Throwable) {
            Logger.w("System colours: could not read them (${t.javaClass.simpleName}: ${t.message}); syscolors left out")
            Result(null)
        }
    }
}
