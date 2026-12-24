package dev.fushicho.loader.logic

import java.util.concurrent.ConcurrentHashMap

/**
 * A theme's colours by the names of Discord's Android resources, as the core wrote them to
 * `themes/native.json` (core/src/themes). A see-through colour has a resource per name and look
 * (`border_subtle_dark`); a solid one only has the raw colour's (`neutral_86`), whose place in the
 * theme depends on Discord's look.
 */
class ThemeColors private constructor(
    private val names: Map<String, Int>,
    private val raw: Map<String, Map<String, Int>>,
) {
    val size: Int get() = names.size + raw.values.sumOf { it.size }

    /** The theme's colour for the resource [name] while Discord shows [look], or null for Discord's own. */
    fun color(name: String, look: String): Int? = names[name] ?: raw[look]?.get(name)

    companion object {
        /** Discord's looks as its JavaScript names them. */
        val LOOKS = listOf("dark", "darker", "midnight", "light")
        private val NAME = Regex("[a-z][a-z0-9_]{0,119}")
        private val HEX = Regex("#[0-9a-f]{6}([0-9a-f]{2})?")

        /** Null when [text] isn't such a file, holds no colours, or belongs to another theme than [key]. */
        fun parse(text: String, key: String): ThemeColors? {
            val file = try {
                JsonValues.parseObject(text)
            } catch (_: JsonValues.InvalidValueException) {
                return null
            }
            if ((file["v"] as? Number)?.toInt() != 1 || file["key"] != key) return null
            val raw = file["raw"] as? Map<*, *>
            val colors = ThemeColors(colors(file["names"]), LOOKS.associateWith { colors(raw?.get(it)) })
            return colors.takeIf { it.size > 0 }
        }

        private fun colors(from: Any?): Map<String, Int> {
            val out = HashMap<String, Int>()
            (from as? Map<*, *>)?.forEach { (name, value) ->
                if (name is String && NAME.matches(name)) argb(value)?.let { out[name] = it }
            }
            return out
        }

        /** Android's number for "#rrggbb" or "#rrggbbaa". */
        private fun argb(value: Any?): Int? {
            if (value !is String || !HEX.matches(value)) return null
            val rgb = value.substring(1, 7).toInt(16)
            val alpha = if (value.length > 7) value.substring(7).toInt(16) else 255
            return (alpha shl 24) or rgb
        }
    }
}

/** [colors] by resource id. A name is looked up once per id: that costs more than the colour itself. */
class ThemeLookup(private val colors: ThemeColors, look: String? = DEFAULT) {
    private val known = ConcurrentHashMap<String, ConcurrentHashMap<Int, Any>>()

    /** The look Discord shows; null while it can't be told, and then only names that say it count. */
    @Volatile
    var look: String? = look
        private set

    /** Discord switches its look; a name nobody knows keeps the last one. */
    fun look(name: String?) {
        val now = if (name == "amoled") "midnight" else name
        if (now in ThemeColors.LOOKS) look = now
    }

    /** The theme's colour for the resource [id], or null for Discord's own. [entryName] gives a resource's name. */
    fun color(id: Int, entryName: (Int) -> String?): Int? {
        if (id ushr 24 != APP_PACKAGE) return null
        val look = look ?: ""
        val byId = known.getOrPut(look) { ConcurrentHashMap() }
        val found = byId[id] ?: run {
            val name = try {
                entryName(id)
            } catch (_: RuntimeException) {
                null
            }
            (name?.let { colors.color(it, look) } ?: NONE).also { byId[id] = it }
        }
        return found as? Int
    }

    companion object {
        /** What Discord's Android side shows until its JavaScript says otherwise. */
        const val DEFAULT = "darker"
        /** The first byte of an app's own resource ids; Android's are 01. */
        private const val APP_PACKAGE = 0x7f
        private val NONE = Any()
    }
}
