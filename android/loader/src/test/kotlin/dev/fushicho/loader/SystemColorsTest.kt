package dev.fushicho.loader

import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.SystemColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class SystemColorsTest {
    @Test fun hexIsLowercaseSixDigitsWithoutAlpha() {
        assertEquals("#000000", SystemColors.hex(0))
        assertEquals("#000000", SystemColors.hex(0xFF000000.toInt()))
        assertEquals("#ffffff", SystemColors.hex(-1))
        assertEquals("#00000a", SystemColors.hex(0x0A))
        assertEquals("#1a2b3c", SystemColors.hex(0x801A2B3C.toInt()))
        assertEquals("#abcdef", SystemColors.hex(0x00ABCDEF))
    }

    @Test fun resourceNamesMatchTheFramework() {
        assertEquals("system_accent1_0", SystemColors.resourceName("accent1", 0))
        assertEquals("system_neutral2_1000", SystemColors.resourceName("neutral2", 1000))
    }

    @Test fun readGivesFivePalettesOfThirteenTonesInOrder() {
        val asked = mutableListOf<String>()
        // Fake colour: palette index in the red byte, tone / 10 in the blue byte.
        val colors = SystemColors.read { palette, tone ->
            asked += SystemColors.resourceName(palette, tone)
            (0xFF shl 24) or (SystemColors.PALETTES.indexOf(palette) shl 16) or (tone / 10)
        }
        assertEquals(listOf("neutral1", "neutral2", "accent1", "accent2", "accent3"), colors.keys.toList())
        assertEquals(65, asked.size)
        assertEquals(65, asked.toSet().size)
        for ((i, palette) in SystemColors.PALETTES.withIndex()) {
            val tones = colors.getValue(palette)
            assertEquals(13, tones.size)
            assertEquals(String.format(java.util.Locale.ROOT, "#%02x0000", i), tones[0])
            assertEquals(String.format(java.util.Locale.ROOT, "#%02x0001", i), tones[1]) // tone 10
            assertEquals(String.format(java.util.Locale.ROOT, "#%02x0032", i), tones[7]) // tone 500
            assertEquals(String.format(java.util.Locale.ROOT, "#%02x0064", i), tones[12]) // tone 1000
        }
        assertTrue(SystemColors.isValid(colors))
    }

    @Test fun readPassesTheSourcesFailureOn() {
        try {
            SystemColors.read { _, tone -> if (tone == 600) throw IllegalStateException("missing") else 0 }
            fail("expected the failure to propagate")
        } catch (e: IllegalStateException) {
            assertEquals("missing", e.message)
        }
    }

    @Test fun isValidRejectsOtherShapes() {
        val good = SystemColors.read { _, _ -> 0x123456 }
        assertTrue(SystemColors.isValid(good))
        assertFalse(SystemColors.isValid(good - "accent3"))
        assertFalse(SystemColors.isValid(good + ("accent1" to good.getValue("accent1").drop(1))))
        assertFalse(SystemColors.isValid(good + ("accent1" to List(13) { "#ABCDEF" })))
        assertFalse(SystemColors.isValid(good + ("extra" to good.getValue("accent1"))))
    }

    private fun parsePayload(js: String): Map<String, Any?> {
        val prefix = "globalThis.__fushicho_native = JSON.parse("
        assertTrue(js.startsWith(prefix))
        assertTrue(js.endsWith(");\n"))
        val literal = js.removePrefix(prefix).removeSuffix(");\n")
        val inner = JsonValues.parseObject("{\"s\":$literal}")["s"] as String
        return JsonValues.parseObject(inner)
    }

    private fun build(syscolors: Map<String, List<String>>?) = PayloadBuilder.build(
        loaderVersion = "0.1.0", bridgeVersion = 1, config = mapOf("a\"</script>" to " "),
        versionName = "357.17", versionCode = 357017L, homePath = "/h", pluginsPath = "/h/plugins",
        safeModeReason = null, startedAt = 1L, syscolors = syscolors,
    )

    @Test fun payloadCarriesSyscolorsWhenGiven() {
        val colors = SystemColors.read { palette, tone -> palette.hashCode() xor tone }
        val js = build(colors)
        // One line of JS: the escaped JSON never breaks the statement.
        assertEquals(1, js.trimEnd('\n').lines().size)
        assertFalse(js.contains(" "))
        val parsed = parsePayload(js)
        assertEquals(colors, parsed["syscolors"])
        assertEquals(mapOf("a\"</script>" to " "), parsed["config"])
    }

    @Test fun payloadLeavesSyscolorsOutWhenNull() {
        val parsed = parsePayload(build(null))
        assertFalse(parsed.containsKey("syscolors"))
    }
}
