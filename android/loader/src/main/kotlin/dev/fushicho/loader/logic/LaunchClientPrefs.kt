package dev.fushicho.loader.logic

/**
 * Discord's "fat client" APK ships both its React Native app and Phoenix, its native rewrite, and
 * picks one at launch from `shared_prefs/discord_fat_client.xml`. Fushicho only works in the React
 * Native app, so the `pinReactNative` tweak keeps that choice on React Native
 * (docs/architecture.md section 7). This is the pure part: it reads the file's text and works out
 * the new text.
 *
 * Names (idea from Unbound's loader, 2026-12; checked in the code of Discord 357.17, for an app
 * start and for a start by a push): Phoenix starts only when the string `launch_client` is
 * `phoenix`. `legacy` is React Native, which is also what a missing or unknown value means there.
 * `unhealthy_phoenix_launches` counts Phoenix starts that didn't stay up. When Discord's servers
 * move an account to Phoenix, the running React Native app writes `launch_client` and
 * `rollout_client` for the next start, so setting `launch_client` back undoes that too. Other
 * entries (`rollout_client`, `last_launch_client`) are left exactly as they are: Discord then takes
 * the move as done and doesn't ask again.
 *
 * The file is Android's SharedPreferences XML: one element per entry inside `<map>`, the entry's
 * name in a `name="..."` attribute, string values as escaped element text, other values in a
 * `value="..."` attribute. The text is edited in place rather than re-serialised, so every other
 * entry keeps its bytes.
 */
object LaunchClientPrefs {
    const val FILE = "discord_fat_client.xml"
    const val KEY = "launch_client"
    const val MARKER = "unhealthy_phoenix_launches"
    const val ROLLOUT = "rollout_client"
    const val REACT_NATIVE = "legacy"

    /** One top-level entry: its element name, where it starts and ends in the text, and its value. */
    data class Entry(val type: String, val start: Int, val end: Int, val value: String?)

    /** What the file holds: every [KEY], [MARKER] and [ROLLOUT] entry. */
    data class Contents(val launchClient: List<Entry>, val marker: List<Entry>, val rollout: List<Entry>)

    data class Plan(
        /** What the file held, for the log: `launch_client=phoenix, unhealthy_phoenix_launches=2`. */
        val held: String,
        /** The new text, or null when nothing needs writing. */
        val newText: String?,
        /** What the new text changes, for the log, or null. */
        val change: String?,
        /** Whether [held] shows something these names don't explain (an unknown value or type). */
        val unexpected: Boolean,
    )

    private const val EMPTY = "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n</map>\n"

    private val MAP_OPEN = Regex("<map\\s*(/?)>")

    /** Finds every top-level element whose `name` attribute is exactly [name]. */
    fun entries(text: String, name: String): List<Entry> {
        val out = ArrayList<Entry>()
        // Element text and attribute values are XML-escaped in this file, so a literal
        // `<type name="...">` can only be a real element.
        val open = Regex("<([A-Za-z]+)\\s+name=\"" + Regex.escape(name) + "\"")
        for (m in open.findAll(text)) {
            val type = m.groupValues[1]
            val tagEnd = text.indexOf('>', m.range.last + 1)
            if (tagEnd < 0) continue
            val selfClosing = text[tagEnd - 1] == '/'
            val end: Int
            val value: String?
            if (selfClosing) {
                end = tagEnd + 1
                value = Regex("value=\"([^\"]*)\"").find(text.substring(m.range.first, tagEnd))?.groupValues?.get(1)?.let(::unescape)
            } else {
                val close = text.indexOf("</$type>", tagEnd + 1)
                if (close < 0) continue
                end = close + type.length + 3
                // A <set> holds child elements; only plain text is a value.
                val inner = text.substring(tagEnd + 1, close)
                value = if (inner.contains('<')) null else unescape(inner)
            }
            out += Entry(type, m.range.first, end, value)
        }
        return out
    }

    /** The entries this tweak cares about, or null when [text] has no `<map>` (not a preferences file). */
    fun read(text: String): Contents? {
        if (MAP_OPEN.find(text) == null) return null
        return Contents(entries(text, KEY), entries(text, MARKER), entries(text, ROLLOUT))
    }

    /** True when the file already keeps React Native: one string `launch_client` = `legacy`, and no marker. */
    fun isPinned(c: Contents): Boolean =
        c.marker.isEmpty() && c.launchClient.size == 1 &&
            c.launchClient[0].type == "string" && c.launchClient[0].value == REACT_NATIVE

    /** [text] with every [KEY] and [MARKER] entry removed and one string `launch_client` = `legacy` added. */
    fun pinned(text: String): String? {
        val c = read(text) ?: return null
        // Remove from the end so earlier offsets stay valid; each removal takes the whitespace in
        // front of the entry with it, so no blank lines are left.
        var out = text
        for (e in (c.launchClient + c.marker).sortedByDescending { it.start }) {
            var from = e.start
            while (from > 0 && out[from - 1].isWhitespace()) from--
            out = out.removeRange(from, e.end)
        }
        val map = MAP_OPEN.find(out) ?: return null
        val entry = "\n    <string name=\"$KEY\">$REACT_NATIVE</string>"
        val replacement = if (map.groupValues[1] == "/") "<map>$entry\n</map>" else map.value + entry
        return out.replaceRange(map.range, replacement)
    }

    /**
     * What to do with the file's text ([text] null: there is no file). Without a saved choice
     * Discord goes by its own default. That is React Native in 357.17, but Phoenix is to replace it
     * one day, and Fushicho would then just be gone: so the choice is written in that case too.
     */
    fun plan(text: String?): Plan {
        if (text == null) return Plan("no saved choice", pinned(EMPTY), "set $KEY=$REACT_NATIVE", unexpected = false)
        val c = read(text) ?: return Plan("not a preferences file", null, null, unexpected = true)
        val held = describe(c)
        val known = c.launchClient.all { it.type == "string" && (it.value == REACT_NATIVE || it.value == "phoenix") } &&
            c.marker.all { it.type == "int" }
        val unexpected = !known
        if (isPinned(c)) return Plan(held, null, null, unexpected)
        val newText = pinned(text) ?: return Plan(held, null, null, unexpected = true)
        val changes = ArrayList<String>()
        if (!(c.launchClient.size == 1 && c.launchClient[0].type == "string" && c.launchClient[0].value == REACT_NATIVE)) {
            changes += "set $KEY=$REACT_NATIVE"
        }
        if (c.marker.isNotEmpty()) changes += "removed $MARKER"
        return Plan(held, newText, changes.joinToString(" and "), unexpected)
    }

    /**
     * `launch_client=phoenix, unhealthy_phoenix_launches=2`; `no launch_client` when absent.
     * `rollout_client=phoenix` means Discord's servers moved this account to Phoenix.
     */
    fun describe(c: Contents): String {
        val parts = ArrayList<String>()
        if (c.launchClient.isEmpty()) parts += "no $KEY"
        for (e in c.launchClient) parts += "$KEY=" + valueText(e, "string")
        for (e in c.marker) parts += "$MARKER=" + valueText(e, "int")
        for (e in c.rollout) parts += "$ROLLOUT=" + valueText(e, "string")
        return parts.joinToString(", ")
    }

    /** The value, shortened, with its element type when it isn't the [expected] one. */
    private fun valueText(e: Entry, expected: String): String {
        val v = (e.value ?: "?").let { if (it.length > 40) it.take(40) + "…" else it }
        return if (e.type == expected) v else "$v (${e.type})"
    }

    /** The character for a numeric reference, or null (kept as written) when it names none. */
    private fun codePoint(cp: Int?): String? =
        if (cp != null && Character.isValidCodePoint(cp)) String(Character.toChars(cp)) else null

    private fun unescape(s: String): String {
        if (!s.contains('&')) return s
        val sb = StringBuilder()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '&') {
                val semi = s.indexOf(';', i)
                if (semi > i) {
                    val ent = s.substring(i + 1, semi)
                    val rep: String? = when {
                        ent == "lt" -> "<"
                        ent == "gt" -> ">"
                        ent == "amp" -> "&"
                        ent == "quot" -> "\""
                        ent == "apos" -> "'"
                        ent.startsWith("#x") -> codePoint(ent.substring(2).toIntOrNull(16))
                        ent.startsWith("#") -> codePoint(ent.substring(1).toIntOrNull())
                        else -> null
                    }
                    if (rep != null) {
                        sb.append(rep)
                        i = semi + 1
                        continue
                    }
                }
            }
            sb.append(c)
            i++
        }
        return sb.toString()
    }
}
