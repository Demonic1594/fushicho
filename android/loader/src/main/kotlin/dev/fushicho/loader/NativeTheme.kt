package dev.fushicho.loader

import android.content.res.ColorStateList
import android.content.res.Resources
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.ThemeColors
import dev.fushicho.loader.logic.ThemeLookup
import java.io.File

/**
 * Shows the theme that is on in what Discord draws natively, such as messages (docs/architecture.md
 * section 8). Every colour there is asked for by id through `Resources`, so that is where the
 * theme's is given instead. Nothing is hooked until a theme is on.
 */
class NativeTheme(private val folder: File) {
    @Volatile
    private var lookup: ThemeLookup? = null
    private var text: String? = null
    private var hooked = false
    private var followsLook = false

    /** What happened, for the diagnostics; null while no theme is on. */
    @Volatile
    var note: String? = null
        private set

    /**
     * Shows the theme [key] from now on, or Discord's own colours when it is null.
     * [classLoader] is Discord's, or null when nothing may be hooked in this start.
     */
    @Synchronized
    fun use(key: String?, classLoader: ClassLoader?) {
        if (key == null) {
            lookup = null
            text = null
            note = null
            return
        }
        val file = File(folder, "native.json")
        val now = if (file.isFile && file.length() <= MAX_BYTES) file.readText(Charsets.UTF_8) else null
        if (now != null && now == text) return // the same as when Discord started
        val colors = now?.let { ThemeColors.parse(it, key) }
        text = now
        if (colors == null) {
            lookup = null
            note = "no colours for $key in ${file.name}"
            Logger.w("Theme: $note; Discord's own are used natively")
            return
        }
        if (!hooked) {
            if (classLoader == null || !hook(classLoader)) {
                note = if (classLoader == null) "left out, because the starts before this one failed" else "Android's colour methods can't be hooked"
                Logger.w("Theme: $key natively: $note")
                return
            }
            hooked = true
        }
        lookup = ThemeLookup(colors, if (followsLook) lookup?.look ?: ThemeLookup.DEFAULT else null)
        note = "${colors.size} colours" + if (followsLook) "" else ", but Discord's switch between looks wasn't found"
        Logger.i("Theme: $key natively, $note")
    }

    private fun hook(classLoader: ClassLoader): Boolean {
        val int = Int::class.javaPrimitiveType!!
        val resources = Resources::class.java
        val names = { param: de.robv.android.xposed.XC_MethodHook.MethodHookParam -> param.thisObject as Resources }
        val getColor = Hooks.findMethod(resources, "getColor", int, Resources.Theme::class.java) ?: return false
        if (!Hooks.before(getColor, "Resources.getColor") { param ->
                lookup?.color(param.args[0] as Int, names(param)::getResourceEntryName)?.let { param.result = it }
            }
        ) return false
        Hooks.findMethod(resources, "getColorStateList", int, Resources.Theme::class.java)?.let { method ->
            Hooks.before(method, "Resources.getColorStateList") { param ->
                lookup?.color(param.args[0] as Int, names(param)::getResourceEntryName)?.let { param.result = ColorStateList.valueOf(it) }
            }
        }
        val module = Hooks.findClass("com.discord.theme.ThemeModule", classLoader)
        val update = module?.let { Hooks.findMethod(it, "updateTheme", String::class.java) }
        followsLook = update != null && Hooks.before(update, "ThemeModule.updateTheme") { param -> lookup?.look(param.args[0] as? String) }
        return true
    }

    private companion object {
        const val MAX_BYTES = 1024 * 1024L
    }
}
