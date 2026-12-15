package dev.fushicho.loader.logic

/**
 * Android's Material You palettes (`android.R.color.system_<palette>_<tone>`, API 31+) as the
 * payload's `syscolors`: `{ neutral1, neutral2, accent1, accent2, accent3 }`, each a list of 13
 * `"#rrggbb"` strings in [TONES] order (docs/architecture.md section 2).
 *
 * Pure logic; the Android side only supplies colour ints through [Source].
 */
object SystemColors {
    /** First Android version with the system colour resources (Android 12, API 31). */
    const val MIN_SDK = 31

    val PALETTES: List<String> = listOf("neutral1", "neutral2", "accent1", "accent2", "accent3")
    val TONES: List<Int> = listOf(0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000)

    /** Gives the ARGB colour of one palette tone; throws when it can't. */
    fun interface Source {
        fun color(palette: String, tone: Int): Int
    }

    /** The framework resource name, e.g. `system_accent1_500`. */
    fun resourceName(palette: String, tone: Int): String = "system_${palette}_$tone"

    /** `#rrggbb` in lowercase; alpha is dropped. */
    fun hex(argb: Int): String {
        // The 0x1000000 bit keeps leading zeros; it is cut off with the first digit.
        return "#" + Integer.toHexString((argb and 0xFFFFFF) or 0x1000000).substring(1)
    }

    /** Reads every palette tone from [source]. Any exception from [source] propagates. */
    fun read(source: Source): Map<String, List<String>> {
        val out = LinkedHashMap<String, List<String>>(PALETTES.size * 2)
        for (palette in PALETTES) {
            val tones = ArrayList<String>(TONES.size)
            for (tone in TONES) tones += hex(source.color(palette, tone))
            out[palette] = tones
        }
        return out
    }

    /** True when [value] has exactly the payload shape (used by tests and as a last check). */
    fun isValid(value: Map<String, List<String>>): Boolean =
        value.keys == PALETTES.toSet() &&
            value.values.all { tones -> tones.size == TONES.size && tones.all { HEX.matches(it) } }

    private val HEX = Regex("#[0-9a-f]{6}")
}
