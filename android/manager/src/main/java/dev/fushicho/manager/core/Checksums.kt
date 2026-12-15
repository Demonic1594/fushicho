// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.InputStream
import java.security.MessageDigest

object Checksums {
    private val hex64 = Regex("^[0-9a-fA-F]{64}$")

    fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).toHex()

    fun sha256(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(1 shl 16)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
        return md.digest().toHex()
    }

    fun sha256(file: File): String = file.inputStream().use(::sha256)

    /**
     * True only if [expected] is a well-formed SHA-256 (64 hex digits, any case, surrounding space
     * ignored) and equals the file's digest. A malformed expectation never matches.
     */
    fun matches(file: File, expected: String): Boolean {
        val want = expected.trim()
        if (!hex64.matches(want)) return false
        if (!file.isFile) return false
        return sha256(file).equals(want, ignoreCase = true)
    }

    private const val DIGITS = "0123456789abcdef"

    private fun ByteArray.toHex(): String {
        val out = StringBuilder(size * 2)
        for (b in this) {
            val v = b.toInt() and 0xff
            out.append(DIGITS[v ushr 4]).append(DIGITS[v and 0x0f])
        }
        return out.toString()
    }
}
