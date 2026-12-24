package dev.fushicho.loader

import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.ThemeColors
import dev.fushicho.loader.logic.ThemeLookup
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ThemeTest {
    private val file = """{"v":1,"key":"harbor-1a2b3c",
        "names":{"border_subtle_dark":"#97979f1f","text_link_light":"#0055aa","Bad Name":"#ffffff","bad_value_dark":"red"},
        "raw":{"darker":{"neutral_86":"#10202a"},"light":{"neutral_86":"#ffeedd"},"midnight":{},"other":{"neutral_1":"#000000"}}}"""

    private fun colors() = ThemeColors.parse(file, "harbor-1a2b3c")!!

    @Test
    fun `colours are read by name, and by Discord's look for raw ones`() {
        val c = colors()
        assertEquals(0x1f97979f, c.color("border_subtle_dark", "light"))
        assertEquals(0xff0055aa.toInt(), c.color("text_link_light", "darker"))
        assertEquals(0xff10202a.toInt(), c.color("neutral_86", "darker"))
        assertEquals(0xffffeedd.toInt(), c.color("neutral_86", "light"))
        assertNull(c.color("neutral_86", "midnight"))
        assertNull(c.color("neutral_86", "dark"))
        assertNull(c.color("Bad Name", "darker"))
        assertNull(c.color("bad_value_dark", "darker"))
        assertEquals(4, c.size)
    }

    @Test
    fun `a file of another theme or without colours isn't used`() {
        assertNull(ThemeColors.parse(file, "moss-000000"))
        for (bad in listOf("", "nope", "[]", """{"v":2,"key":"a","names":{"a_dark":"#ffffff"}}""", """{"v":1,"key":"a"}""", """{"v":1,"key":"a","names":[],"raw":3}""")) {
            assertNull(bad, ThemeColors.parse(bad, "a"))
        }
    }

    @Test
    fun `a resource is looked up by its name once per look, and only Discord's own`() {
        val asked = ArrayList<Int>()
        val lookup = ThemeLookup(colors())
        fun color(id: Int) = lookup.color(id) { asked += it; mapOf(0x7f060001 to "neutral_86", 0x7f060002 to "white")[it] }
        // Until Discord says otherwise it shows "darker".
        assertEquals(0xff10202a.toInt(), color(0x7f060001))
        assertEquals(0xff10202a.toInt(), color(0x7f060001))
        assertNull(color(0x7f060002))
        assertNull(color(0x7f060002))
        assertNull(color(0x7f060003))
        assertEquals(listOf(0x7f060001, 0x7f060002, 0x7f060003), asked)
        assertNull("Android's own colours are left alone", color(0x01060001))
        assertEquals(3, asked.size)
        lookup.look("light")
        assertEquals(0xffffeedd.toInt(), color(0x7f060001))
        lookup.look("amoled") // an older name of midnight
        assertNull(color(0x7f060001))
        lookup.look(null)
        lookup.look("something-new")
        assertNull("an unknown look keeps the last one", color(0x7f060001))
        lookup.look("darker")
        assertEquals(0xff10202a.toInt(), color(0x7f060001))
    }

    @Test
    fun `a name that can't be read keeps Discord's colour`() {
        assertNull(ThemeLookup(colors()).color(0x7f060001) { throw IllegalStateException("no such resource") })
    }

    @Test
    fun `while Discord's look can't be told, only names that say it are coloured`() {
        val lookup = ThemeLookup(colors(), null)
        assertNull(lookup.color(0x7f060001) { "neutral_86" })
        assertEquals(0x1f97979f, lookup.color(0x7f060002) { "border_subtle_dark" })
    }

    @Test
    fun `the config names the theme that is on`() {
        fun on(value: Any?) = ConfigModel.activeTheme(mapOf("themes" to mapOf("on" to value)))
        assertEquals("harbor-1a2b3c", on("harbor-1a2b3c"))
        for (bad in listOf("", "../secrets", "a/b", "A", "a.json", 3, null, "a".repeat(80))) assertNull("$bad", on(bad))
        assertNull(ConfigModel.activeTheme(emptyMap()))
        assertNull(ConfigModel.activeTheme(mapOf("themes" to "x")))
        val kept = ConfigModel.normalize(mapOf("themes" to mapOf("on" to "harbor-1a2b3c", "list" to listOf(mapOf("key" to "harbor-1a2b3c"))))).config
        assertEquals("harbor-1a2b3c", ConfigModel.activeTheme(kept))
    }

    private fun payload(theme: String?, note: String? = null) = PayloadBuilder.build("1", 1, emptyMap(), null, null, "/h", "/h/plugins", null, theme = theme, nativeTheme = note)

    @Test
    fun `the core gets the theme's colours as text, and only when there are some`() {
        val text = "{\"v\":1,\"k\":\"a\u2028'\\\\\"}"
        val lines = payload(text, "2 hooks").trimEnd('\n').split('\n')
        assertEquals(2, lines.size)
        assertTrue(lines[1].startsWith("globalThis.__fushicho_theme = \"") && lines[1].endsWith(";"))
        assertFalse(lines[1].contains('\u2028'))
        assertEquals(text, JSONTokener(lines[1].removePrefix("globalThis.__fushicho_theme = ").removeSuffix(";")).nextValue())
        val native = JSONObject(JSONTokener(lines[0].removePrefix("globalThis.__fushicho_native = JSON.parse(").removeSuffix(");")).nextValue() as String)
        assertEquals("2 hooks", native.getString("nativeTheme"))
        assertFalse(payload(null).contains("heme"))
        assertNotNull(payload(null))
    }
}
