// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LookTest {
    @Test
    fun contrastRatioMatchesWcag() {
        assertEquals(21.0, Contrast.ratio(0xFF000000.toInt(), 0xFFFFFFFF.toInt()), 0.01)
        assertEquals(1.0, Contrast.ratio(0xFF777777.toInt(), 0xFF777777.toInt()), 0.0001)
        // #767676 on white is the classic "just passes AA" grey.
        assertEquals(4.54, Contrast.ratio(0xFF767676.toInt(), 0xFFFFFFFF.toInt()), 0.01)
    }

    @Test
    fun fushichoPalettesKeepTextReadable() {
        for (dark in listOf(true, false)) {
            val roles = Palettes.fushicho(dark)
            assertEquals(dark, roles.dark)
            for ((name, fg, bg) in roles.textPairs()) {
                val r = Contrast.ratio(fg, bg)
                assertTrue("${if (dark) "dark" else "light"} $name is only %.2f:1".format(r), r >= Contrast.TEXT)
            }
        }
    }

    @Test
    fun ensureFixesLowContrastAndKeepsGoodColours() {
        val bg = 0xFFFFFFFF.toInt()
        val good = 0xFF333333.toInt()
        assertEquals(good, Contrast.ensure(good, bg))
        val pale = 0xFFFFC0A0.toInt()
        val fixed = Contrast.ensure(pale, bg)
        assertTrue(Contrast.ratio(fixed, bg) >= Contrast.TEXT)
        // On a dark background it lightens instead.
        val darkBg = 0xFF101010.toInt()
        val dim = 0xFF402010.toInt()
        val lifted = Contrast.ensure(dim, darkBg)
        assertTrue(Contrast.ratio(lifted, darkBg) >= Contrast.TEXT)
        assertTrue(Contrast.luminance(lifted) > Contrast.luminance(dim))
    }

    /** A deliberately bad system palette: every tone a mid grey-ish hue, so text needs fixing. */
    private fun flatTones(palette: SystemPalette, tone: Int): Int {
        val base = when (palette) {
            SystemPalette.ACCENT1 -> 0x40
            SystemPalette.ACCENT2 -> 0x30
            SystemPalette.NEUTRAL1 -> 0x10
            SystemPalette.NEUTRAL2 -> 0x20
        }
        val v = (255 - tone * 255 / 1000 + base / 4).coerceIn(0, 255)
        return (0xFF shl 24) or (v shl 16) or ((v * 9 / 10) shl 8) or (v * 8 / 10)
    }

    @Test
    fun systemColoursAreMadeReadable() {
        for (dark in listOf(true, false)) {
            val roles = Palettes.system(dark) { p, t ->
                assertTrue("tone $t", t in Palettes.SYSTEM_TONES)
                flatTones(p, t)
            }
            for ((name, fg, bg) in roles.textPairs()) {
                assertTrue("system ${if (dark) "dark" else "light"} $name", Contrast.ratio(fg, bg) >= Contrast.TEXT)
            }
            // Status colours stay Fushicho's.
            assertEquals(Palettes.fushicho(dark).errorContainer, roles.errorContainer)
        }
    }

    @Test
    fun blendIsLinearPerChannel() {
        assertEquals(0xFF808080.toInt(), Contrast.blend(0xFF000000.toInt(), 0xFFFFFFFF.toInt(), 0.5))
        assertEquals(0xFF102030.toInt(), Contrast.blend(0xFF102030.toInt(), 0xFFFFFFFF.toInt(), 0.0))
        assertEquals(0xFFFFFFFF.toInt(), Contrast.blend(0xFF102030.toInt(), 0xFFFFFFFF.toInt(), 2.0))
    }

    @Test
    fun colourChoiceNeedsAndroid12() {
        assertEquals(ColorChoice.FUSHICHO, ColorChoice.fromKey(null))
        assertEquals(ColorChoice.SYSTEM, ColorChoice.fromKey("system"))
        assertFalse(ColorChoice.useSystem(ColorChoice.SYSTEM, 30))
        assertTrue(ColorChoice.useSystem(ColorChoice.SYSTEM, 31))
        assertFalse(ColorChoice.useSystem(ColorChoice.FUSHICHO, 35))
    }

    @Test
    fun svgPathParsesAbsoluteAndRelativeCommands() {
        val ops = SvgPath.parse("M4 10.5L12 4 l8,6.5 H6 v9 C1 2 3 4 5 6 c1 1 2 2 3 3 Z m1-1 h2")
        assertEquals(PathOp.MoveTo(4f, 10.5f), ops[0])
        assertEquals(PathOp.LineTo(12f, 4f), ops[1])
        assertEquals(PathOp.LineTo(20f, 10.5f), ops[2])
        assertEquals(PathOp.LineTo(6f, 10.5f), ops[3])
        assertEquals(PathOp.LineTo(6f, 19.5f), ops[4])
        assertEquals(PathOp.CubicTo(1f, 2f, 3f, 4f, 5f, 6f), ops[5])
        assertEquals(PathOp.CubicTo(6f, 7f, 7f, 8f, 8f, 9f), ops[6])
        assertEquals(PathOp.Close, ops[7])
        // After Z the pen is back at the start of the sub-path (4, 10.5).
        assertEquals(PathOp.MoveTo(5f, 9.5f), ops[8])
        assertEquals(PathOp.LineTo(7f, 9.5f), ops[9])
    }

    @Test
    fun svgPathTreatsExtraPairsAfterMoveAsLines() {
        assertEquals(listOf(PathOp.MoveTo(1f, 1f), PathOp.LineTo(2f, 2f), PathOp.LineTo(3f, -3f)), SvgPath.parse("M1 1 2 2 3-3"))
        assertEquals(listOf(PathOp.MoveTo(0.5f, 0.25f)), SvgPath.parse("M.5.25"))
    }

    @Test(expected = SvgPath.Invalid::class)
    fun svgPathRejectsArcs() {
        SvgPath.parse("M0 0 A2 2 0 1 0 4 4")
    }

    @Test(expected = SvgPath.Invalid::class)
    fun svgPathRejectsMissingNumbers() {
        SvgPath.parse("M0 0 L4")
    }
}
