// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * Reads and changes `safeMode` in Fushicho's config.json (docs/architecture.md section 3) without
 * rewriting the rest of the file: only the characters of the `safeMode` value change, so unknown
 * keys, their order, numbers and formatting stay exactly as they were. The whole file is checked to
 * be one valid JSON object first; anything else is refused rather than "repaired".
 */
object ConfigJson {
    const val SAFE_MODE = "safeMode"

    class Invalid(message: String) : Exception(message)

    /** One key of the top-level object and where its value is ([start] inclusive, [end] exclusive). */
    data class Member(val key: String, val start: Int, val end: Int)

    /** The top-level members, in file order. Throws [Invalid] unless [text] is a single JSON object. */
    fun members(text: String): List<Member> = Scanner(text).document()

    /** The text of one JSON string literal (with its quotes), unescaped. Throws [Invalid] otherwise. */
    fun stringValue(literal: String): String = Scanner(literal).stringOnly()

    /**
     * The value of `safeMode`, or null when the key is missing or not a boolean. With a key given
     * twice, the last one counts (as in JSON.parse).
     */
    fun safeMode(text: String): Boolean? {
        val m = members(text).lastOrNull { it.key == SAFE_MODE } ?: return null
        return when (text.substring(m.start, m.end)) {
            "true" -> true
            "false" -> false
            else -> null
        }
    }

    /** [text] with `safeMode` set to [on]: every top-level `safeMode` value is replaced, or the key is added first. */
    fun withSafeMode(text: String, on: Boolean): String {
        val value = on.toString()
        val found = members(text).filter { it.key == SAFE_MODE }
        if (found.isEmpty()) return insertFirst(text, "\"$SAFE_MODE\": $value")
        val out = StringBuilder(text)
        for (m in found.sortedByDescending { it.start }) out.replace(m.start, m.end, value)
        return out.toString()
    }

    private fun insertFirst(text: String, member: String): String {
        val open = text.indexOf('{')
        val members = members(text)
        if (members.isEmpty()) {
            val close = text.lastIndexOf('}')
            return text.substring(0, open + 1) + "\n  " + member + "\n" + text.substring(close)
        }
        // Same indentation as the line of the first key, when the file is pretty-printed.
        val after = text.substring(open + 1)
        val ws = after.takeWhile { it == ' ' || it == '\t' || it == '\n' || it == '\r' }
        val indent = if (ws.contains('\n')) ws.substringAfterLast('\n') else " "
        val lineBreak = if (ws.contains('\n')) "\n" else ""
        return text.substring(0, open + 1) + lineBreak + indent + member + "," + text.substring(open + 1)
    }

    /** A strict JSON (RFC 8259) checker that records where the top-level values are. */
    private class Scanner(private val s: String) {
        private var i = 0

        fun document(): List<Member> {
            if (s.startsWith("﻿")) i = 1
            ws()
            if (peek() != '{') fail("config.json is not a JSON object")
            val members = obj(0, top = true)
            ws()
            if (i != s.length) fail("unexpected text after the object")
            return members
        }

        fun stringOnly(): String {
            ws()
            val value = string()
            ws()
            if (i != s.length) fail("unexpected text after the string")
            return value
        }

        private fun obj(depth: Int, top: Boolean): List<Member> {
            if (depth > MAX_DEPTH) fail("nested too deeply")
            expect('{')
            val out = ArrayList<Member>()
            ws()
            if (peek() == '}') { i++; return out }
            while (true) {
                ws()
                if (peek() != '"') fail("expected a key")
                val key = string()
                ws()
                expect(':')
                ws()
                val start = i
                value(depth + 1)
                if (top) out.add(Member(key, start, i))
                ws()
                when (next()) {
                    ',' -> continue
                    '}' -> return out
                    else -> fail("expected , or }")
                }
            }
        }

        private fun array(depth: Int) {
            if (depth > MAX_DEPTH) fail("nested too deeply")
            expect('[')
            ws()
            if (peek() == ']') { i++; return }
            while (true) {
                ws()
                value(depth + 1)
                ws()
                when (next()) {
                    ',' -> continue
                    ']' -> return
                    else -> fail("expected , or ]")
                }
            }
        }

        private fun value(depth: Int) {
            when (val c = peek()) {
                '{' -> obj(depth, top = false)
                '[' -> array(depth)
                '"' -> string()
                't' -> literal("true")
                'f' -> literal("false")
                'n' -> literal("null")
                else -> if (c == '-' || c in '0'..'9') number() else fail("unexpected character")
            }
        }

        private fun string(): String {
            expect('"')
            val sb = StringBuilder()
            while (true) {
                if (i >= s.length) fail("unterminated string")
                val c = s[i++]
                when {
                    c == '"' -> return sb.toString()
                    c == '\\' -> {
                        if (i >= s.length) fail("unterminated string")
                        when (val e = s[i++]) {
                            '"', '\\', '/' -> sb.append(e)
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (i + 4 > s.length) fail("bad \\u escape")
                                val hex = s.substring(i, i + 4)
                                if (!hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) fail("bad \\u escape")
                                sb.append(hex.toInt(16).toChar())
                                i += 4
                            }
                            else -> fail("bad escape")
                        }
                    }
                    c < ' ' -> fail("control character in a string")
                    else -> sb.append(c)
                }
            }
        }

        private fun number() {
            if (peek() == '-') i++
            when {
                peek() == '0' -> i++
                peek() in '1'..'9' -> while (peek() in '0'..'9') i++
                else -> fail("bad number")
            }
            if (peek() == '.') {
                i++
                if (peek() !in '0'..'9') fail("bad number")
                while (peek() in '0'..'9') i++
            }
            if (peek() == 'e' || peek() == 'E') {
                i++
                if (peek() == '+' || peek() == '-') i++
                if (peek() !in '0'..'9') fail("bad number")
                while (peek() in '0'..'9') i++
            }
        }

        private fun literal(word: String) {
            if (!s.startsWith(word, i)) fail("unexpected word")
            i += word.length
        }

        private fun ws() {
            while (i < s.length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++
        }

        private fun peek(): Char = if (i < s.length) s[i] else '\u0000'
        private fun next(): Char = if (i < s.length) s[i++] else fail("unexpected end")
        private fun expect(c: Char) { if (next() != c) fail("expected $c") }
        private fun fail(why: String): Nothing = throw Invalid("config.json isn't valid JSON ($why at character $i)")

        companion object { const val MAX_DEPTH = 256 }
    }
}
