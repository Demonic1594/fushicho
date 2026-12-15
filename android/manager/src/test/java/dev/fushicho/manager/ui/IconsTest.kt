// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import dev.fushicho.manager.core.PathOp
import dev.fushicho.manager.core.SvgPath
import org.junit.Assert.assertTrue
import org.junit.Test

/** The icon drawings parse and stay on their grids (24×24 icons, the 128×128 mark). */
class IconsTest {
    private fun points(ops: List<PathOp>): List<Pair<Float, Float>> = ops.flatMap {
        when (it) {
            is PathOp.MoveTo -> listOf(it.x to it.y)
            is PathOp.LineTo -> listOf(it.x to it.y)
            is PathOp.CubicTo -> listOf(it.x1 to it.y1, it.x2 to it.y2, it.x to it.y)
            PathOp.Close -> emptyList()
        }
    }

    @Test
    fun everyIconParsesInsideItsGrid() {
        for (icon in Icon.entries) {
            assertTrue("${icon.name} draws nothing", icon.ops.isNotEmpty() || icon.circles.isNotEmpty())
            assertTrue("${icon.name}: circles come in threes", icon.circles.size % 3 == 0)
            for ((x, y) in points(icon.ops)) assertTrue("${icon.name} leaves the grid at $x,$y", x in 1f..23f && y in 1f..23f)
            val c = icon.circles
            for (i in c.indices step 3) {
                assertTrue("${icon.name} circle", c[i] - c[i + 2] >= 1f && c[i] + c[i + 2] <= 23f && c[i + 1] - c[i + 2] >= 1f && c[i + 1] + c[i + 2] <= 23f)
            }
        }
    }

    @Test
    fun phoenixMarkParses() {
        for (part in PhoenixShape.PARTS) {
            val pts = points(SvgPath.parse(part))
            assertTrue(pts.isNotEmpty())
            for ((x, y) in pts) assertTrue("$x,$y", x in 0f..128f && y in 0f..128f)
        }
    }
}
