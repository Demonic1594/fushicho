package dev.fushicho.loader.logic

import java.nio.ByteBuffer
import kotlin.math.abs

/**
 * The fonts that are on, as the core wrote them to `fonts/active.json` (core/src/looks/fonts.ts):
 * one for text and one for code, each with the files it has. [pick] says which of them stands in
 * for a font file of Discord's.
 */
class FontPlan private constructor(private val text: Font?, private val code: Font?) {
    /** [variable]: one file for all weights from [min] to [max]. */
    private class Face(val file: String, val min: Int, val max: Int, val italic: Boolean) {
        val variable get() = min < max
        fun distance(weight: Int) = if (weight in min..max) 0 else minOf(abs(weight - min), abs(weight - max))
    }

    private class Font(val name: String, val faces: List<Face>)

    /** The file (inside the Fushicho folder), and how heavy it is to be drawn. */
    data class Pick(val file: String, val weight: Int, val italic: Boolean, val variable: Boolean)

    /** The core's own name for this choice; it gets it back, to tell whether it still has to be shown by a restart. */
    var key: String = ""
        private set

    /** For the diagnostics. */
    val name: String = listOfNotNull(text?.name, code?.let { "code: ${it.name}" }).joinToString(", ")

    /** What to draw in place of Discord's font file [asset], or null to leave that one. */
    fun pick(asset: String): Pick? {
        val m = ASSET.matchEntire(asset) ?: return null
        val (family, style, suffix) = m.destructured
        val font = when {
            family == "ggsans" || family.startsWith("ABCGinto") -> text
            family == "ggmono" || family == "SourceCodePro" -> code
            else -> null
        } ?: return null
        val italic = style.endsWith("Italic") || suffix.contains("italic")
        val named = WEIGHTS[style.removeSuffix("Italic")] ?: 400
        val weight = if (suffix.contains("bold")) maxOf(named, 700) else named
        // Without a slanted file Android slants the upright one itself.
        val faces = font.faces.filter { it.italic == italic }.ifEmpty { font.faces }
        val face = faces.minByOrNull { it.distance(weight) } ?: return null
        return Pick(face.file, weight.coerceIn(face.min, face.max), face.italic, face.variable)
    }

    companion object {
        private val ASSET = Regex("fonts/([A-Za-z]+)-([A-Za-z]+)((?:_bold)?(?:_italic)?)\\.(?:ttf|otf)")
        private val FILE = Regex("fonts(/[A-Za-z0-9][A-Za-z0-9._-]*)+\\.(ttf|otf)")
        private val WEIGHTS = mapOf(
            "Thin" to 100, "ExtraLight" to 200, "Light" to 300, "Normal" to 400, "Regular" to 400, "" to 400, "Medium" to 500,
            "Semibold" to 600, "SemiBold" to 600, "Bold" to 700, "ExtraBold" to 800, "Black" to 900,
        )

        /** Whether [path] can be a font's file: inside `fonts`, with a font's ending. */
        fun isFontFile(path: String): Boolean = FILE.matches(path)

        /**
         * The weights a font file has: from its `fvar` table when one file has several, else the one
         * its `OS/2` table names. 400 for a file that can't be read that far.
         */
        fun weightsOf(font: ByteArray): IntRange = try {
            val b = ByteBuffer.wrap(font)
            fun u16(at: Int) = b.getShort(at).toInt() and 0xffff
            fun tag(at: Int) = String(font, at, 4, Charsets.ISO_8859_1)
            val tables = (0 until u16(4)).associate { tag(12 + it * 16) to b.getInt(12 + it * 16 + 8) }
            val axis = tables["fvar"]?.let { t -> (0 until u16(t + 8)).map { t + u16(t + 4) + it * u16(t + 10) }.firstOrNull { tag(it) == "wght" } }
            val one = tables["OS/2"]?.let { u16(it + 4) }?.takeIf { it in 1..1000 } ?: 400
            // Fixed-point numbers with 16 bits behind the point.
            if (axis == null) one..one else ((b.getInt(axis + 4) shr 16).coerceIn(1, 1000)..(b.getInt(axis + 12) shr 16).coerceIn(1, 1000)).takeIf { !it.isEmpty() } ?: one..one
        } catch (_: RuntimeException) {
            400..400
        }

        /** Null when [text] isn't such a file or names no font. */
        fun parse(text: String): FontPlan? {
            val file = try {
                JsonValues.parseObject(text)
            } catch (_: JsonValues.InvalidValueException) {
                return null
            }
            if ((file["v"] as? Number)?.toInt() != 1) return null
            val plan = FontPlan(font(file["text"]), font(file["code"]))
            plan.key = file["key"] as? String ?: ""
            return plan.takeIf { it.text != null || it.code != null }
        }

        private fun font(from: Any?): Font? {
            val map = from as? Map<*, *> ?: return null
            val faces = (map["faces"] as? List<*>).orEmpty().mapNotNull { f ->
                val face = f as? Map<*, *> ?: return@mapNotNull null
                val file = face["file"] as? String ?: return@mapNotNull null
                val min = (face["min"] as? Number)?.toInt() ?: return@mapNotNull null
                val max = (face["max"] as? Number)?.toInt() ?: return@mapNotNull null
                if (isFontFile(file) && min in 1..max && max <= 1000) Face(file, min, max, face["italic"] == true) else null
            }
            return if (faces.isEmpty()) null else Font(map["name"] as? String ?: "?", faces)
        }
    }
}
