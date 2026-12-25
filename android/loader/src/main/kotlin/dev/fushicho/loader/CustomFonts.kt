package dev.fushicho.loader

import android.content.res.AssetManager
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontStyle
import android.os.Build
import dev.fushicho.loader.logic.FontPlan
import dev.fushicho.loader.logic.Logger
import java.io.File
import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.ConcurrentHashMap

/**
 * Draws Discord's text in the fonts that are on. Discord loads its own from files in the app, for
 * React Native and for its native views alike, and obfuscates the code that does. So the font is
 * exchanged one step later, where Android opens such a file. The rest of what Discord builds from
 * it stays, such as NotoSans for letters the font doesn't have. Nothing is hooked while no font is on.
 */
class CustomFonts(private val home: File) {
    private class Loaded(val pick: FontPlan.Pick, val file: File)

    private val fonts = ConcurrentHashMap<String, Font>()
    private val failed: MutableSet<String> = Collections.newSetFromMap(ConcurrentHashMap())

    /** What happened, for the diagnostics; null while no font is on. */
    @Volatile
    var note: String? = null
        private set

    /** [FontPlan.key] of the fonts this process started with. */
    var key: String = ""
        private set

    /** Call before Discord loads its first font. A change of fonts needs a new process: Discord and Android keep the ones they have. */
    fun install() {
        val list = File(home, "fonts/active.json")
        if (!list.isFile || list.length() > MAX_BYTES) return
        val plan = FontPlan.parse(list.readText(Charsets.UTF_8))
        if (plan == null) {
            note = "${list.name} can't be read"
            Logger.w("Fonts: $note")
            return
        }
        key = plan.key
        fun find(asset: Any?): Loaded? = (asset as? String)?.let(plan::pick)?.let { Loaded(it, File(home, it.file)) }?.takeIf { it.file.path !in failed }

        val typeface = Hooks.findMethod(Typeface::class.java, "createFromAsset", AssetManager::class.java, String::class.java)
        var hooked = typeface != null && Hooks.before(typeface, "Typeface.createFromAsset") { param ->
            find(param.args[1])?.let { guarded(it) { typeface(it) } }?.let { param.result = it }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) hooked = hookBuilder(::find) && hooked
        note = plan.name + if (hooked) "" else ", but Android's font methods can't be hooked"
        Logger.i("Fonts: $note")
    }

    /** The Android 10 way: a builder per file, whose font Discord then puts in a family with its fallbacks. */
    private fun hookBuilder(find: (Any?) -> Loaded?): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val builder = Font.Builder::class.java
        val constructor = try {
            builder.getDeclaredConstructor(AssetManager::class.java, String::class.java)
        } catch (_: NoSuchMethodException) {
            return false
        }
        val build = Hooks.findMethod(builder, "build") ?: return false
        val ours = Collections.synchronizedMap(WeakHashMap<Any, Loaded>())
        return Hooks.after(constructor, "Font.Builder") { param ->
            find(param.args[1])?.let { ours[param.thisObject] = it }
        } && Hooks.before(build, "Font.Builder.build") { param ->
            val from = ours.remove(param.thisObject) ?: return@before
            guarded(from) { fonts.getOrPut(from.pick.toString()) { font(from) } }?.let { param.result = it }
        }
    }

    private fun font(from: Loaded): Font {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) error("needs Android 10")
        val b = Font.Builder(from.file).setWeight(from.pick.weight)
            .setSlant(if (from.pick.italic) FontStyle.FONT_SLANT_ITALIC else FontStyle.FONT_SLANT_UPRIGHT)
        if (from.pick.variable) b.setFontVariationSettings("'wght' ${from.pick.weight}")
        return b.build()
    }

    private fun typeface(from: Loaded): Typeface? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return Typeface.createFromFile(from.file)
        val b = Typeface.Builder(from.file).setWeight(from.pick.weight).setItalic(from.pick.italic)
        if (from.pick.variable) b.setFontVariationSettings("'wght' ${from.pick.weight}")
        return b.build()
    }

    /** Discord's own font is drawn when ours can't be, and the reason is logged once. */
    private fun <T> guarded(from: Loaded, load: () -> T?): T? = try {
        load() ?: throw java.io.IOException("Android can't read it")
    } catch (t: Throwable) {
        if (failed.add(from.file.path)) {
            note = "${from.pick.file} can't be loaded: ${t.message}"
            Logger.w("Fonts: ${from.pick.file} can't be loaded; Discord's own is used", t)
        }
        null
    }

    private companion object {
        const val MAX_BYTES = 64 * 1024L
    }
}
