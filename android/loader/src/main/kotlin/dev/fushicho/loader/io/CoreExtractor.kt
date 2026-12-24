package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import java.io.File
import java.io.InputStream
import java.util.zip.CRC32
import java.util.zip.ZipFile

/**
 * Copies the core bundle out of the loader APK into `home/fushicho.js`. The file is only
 * rewritten when its size or CRC-32 differs from the packaged one, so a damaged or edited copy
 * is repaired on the next start.
 */
object CoreExtractor {
    /** Returns true when [target] now holds the packaged entry. */
    fun fromApk(apk: File, entryName: String, target: File): Boolean {
        ZipFile(apk).use { zip ->
            val entry = zip.getEntry(entryName) ?: run {
                Logger.e("$entryName is missing from ${apk.name}")
                return false
            }
            if (entry.size >= 0 && entry.crc >= 0 && isSame(target, entry.size, entry.crc)) return true
            val bytes = zip.getInputStream(entry).use { it.readBytes() }
            AtomicFiles.write(target, bytes, sync = false)
            Logger.i("Extracted ${target.name} (${bytes.size} bytes)")
            return true
        }
    }

    /** Fallback when the APK path is unknown: read the asset through a stream (e.g. a class loader resource). */
    fun fromStream(open: () -> InputStream?, target: File): Boolean {
        val bytes = open()?.use { it.readBytes() } ?: return false
        if (isSame(target, bytes.size.toLong(), crc(bytes))) return true
        AtomicFiles.write(target, bytes, sync = false)
        Logger.i("Extracted the core from a resource stream (${bytes.size} bytes)")
        return true
    }

    /** The first [count] bytes of [input], or fewer when it ends before that. */
    fun firstBytes(input: InputStream, count: Int): ByteArray {
        val buf = ByteArray(count)
        var got = 0
        while (got < count) {
            val n = input.read(buf, got, count - got)
            if (n < 0) break
            got += n
        }
        return buf.copyOf(got)
    }

    fun crc(bytes: ByteArray): Long = CRC32().apply { update(bytes) }.value

    private fun isSame(target: File, size: Long, crc: Long): Boolean {
        if (!target.isFile || target.length() != size) return false
        val c = CRC32()
        target.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                c.update(buf, 0, n)
            }
        }
        return c.value == crc
    }
}
