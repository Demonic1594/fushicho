// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** One drawing command of a path, in absolute coordinates. */
sealed class PathOp {
    data class MoveTo(val x: Float, val y: Float) : PathOp()
    data class LineTo(val x: Float, val y: Float) : PathOp()
    data class CubicTo(val x1: Float, val y1: Float, val x2: Float, val y2: Float, val x: Float, val y: Float) : PathOp()
    object Close : PathOp()
}

/**
 * A small parser for SVG path data, enough for the manager's own icons and the Fushicho mark:
 * M, L, H, V, C and Z, in absolute (upper case) and relative (lower case) form, with numbers
 * separated by spaces or commas. Everything is turned into absolute [PathOp]s. Pure.
 */
object SvgPath {
    class Invalid(message: String) : IllegalArgumentException(message)

    fun parse(data: String): List<PathOp> {
        val tokens = tokenize(data)
        val ops = ArrayList<PathOp>()
        var i = 0
        var cmd = ' '
        var x = 0f
        var y = 0f
        var startX = 0f
        var startY = 0f
        fun num(): Float {
            val t = tokens.getOrNull(i) ?: throw Invalid("Path ends in the middle of a command")
            i++
            return t.toFloatOrNull() ?: throw Invalid("Expected a number, found \"$t\"")
        }
        while (i < tokens.size) {
            val t = tokens[i]
            if (t.length == 1 && t[0].isLetter()) {
                cmd = t[0]
                i++
                if (cmd == 'Z' || cmd == 'z') {
                    ops += PathOp.Close
                    x = startX
                    y = startY
                    continue
                }
            } else if (cmd == ' ') {
                throw Invalid("Path data must start with a command")
            }
            val rel = cmd.isLowerCase()
            val ox = if (rel) x else 0f
            val oy = if (rel) y else 0f
            when (cmd.uppercaseChar()) {
                'M' -> {
                    x = ox + num(); y = oy + num()
                    startX = x; startY = y
                    ops += PathOp.MoveTo(x, y)
                    // Further coordinate pairs after M are line-tos.
                    cmd = if (rel) 'l' else 'L'
                }
                'L' -> { x = ox + num(); y = oy + num(); ops += PathOp.LineTo(x, y) }
                'H' -> { x = (if (rel) x else 0f) + num(); ops += PathOp.LineTo(x, y) }
                'V' -> { y = (if (rel) y else 0f) + num(); ops += PathOp.LineTo(x, y) }
                'C' -> {
                    val x1 = ox + num(); val y1 = oy + num()
                    val x2 = ox + num(); val y2 = oy + num()
                    x = ox + num(); y = oy + num()
                    ops += PathOp.CubicTo(x1, y1, x2, y2, x, y)
                }
                else -> throw Invalid("Unsupported path command '$cmd'")
            }
        }
        return ops
    }

    private fun tokenize(data: String): List<String> {
        val out = ArrayList<String>()
        val sb = StringBuilder()
        fun flush() {
            if (sb.isNotEmpty()) out += sb.toString()
            sb.setLength(0)
        }
        for (ch in data) {
            when {
                ch.isLetter() && ch != 'e' && ch != 'E' -> { flush(); out += ch.toString() }
                ch == ',' || ch.isWhitespace() -> flush()
                ch == '-' && sb.isNotEmpty() && sb.last() != 'e' && sb.last() != 'E' -> { flush(); sb.append(ch) }
                ch == '.' && '.' in sb -> { flush(); sb.append(ch) }
                else -> sb.append(ch)
            }
        }
        flush()
        return out
    }
}
