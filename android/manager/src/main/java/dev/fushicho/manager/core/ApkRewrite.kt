// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.DefaultApkSignerEngine
import com.android.apksig.util.DataSources
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.zip.CRC32
import java.util.zip.Deflater

/** The key an APK is signed with: the manager's own per-install key (see [SigningKey.apkSigner]). */
class ApkSigningKey(val privateKey: PrivateKey, val certificates: List<X509Certificate>)

/**
 * Writes a copy of an APK with a replaced AndroidManifest.xml and signs it again (APK Signature
 * Scheme v2 and v3, minimum SDK 28 like the manager; v1 is not needed from Android 7 on).
 *
 * Every other entry is copied byte for byte, still compressed, so a 150 MB Discord APK is not
 * inflated again. Alignment matches zipalign's rules and LSPatch's own output:
 * - uncompressed entries start on a 4-byte boundary (resources.arsc must stay uncompressed and
 *   aligned for Android 11+ to map it);
 * - uncompressed native libraries (`.so`) on a 16 KiB boundary, which is also a 4 KiB one, so they
 *   can be mapped straight from the APK on 4 KiB and 16 KiB page devices;
 * - LSPatch's nested original APK on a 4 KiB boundary, as LSPatch writes it.
 * The padding goes into an extra field with zipalign's alignment header (ID 0xD935), which apksig
 * also understands.
 *
 * Old JAR signature files (META-INF/MANIFEST.MF, *.SF, *.RSA, *.DSA, *.EC) are dropped, and the APK
 * Signing Block of the input is not copied: the output gets a new one.
 */
object ApkRewriter {
    const val MANIFEST = "AndroidManifest.xml"
    const val ALIGN_DEFAULT = 4
    const val ALIGN_PAGE = 4096
    const val ALIGN_NATIVE_LIB = 16384
    const val MIN_SDK = 28

    private const val LFH_SIG = 0x04034b50
    private const val CDH_SIG = 0x02014b50
    private const val EOCD_SIG = 0x06054b50
    private const val ALIGNMENT_EXTRA_ID = 0xD935
    private const val FLAG_DATA_DESCRIPTOR = 0x08

    /** Data alignment of an entry in the output (1 = none, for compressed entries). */
    fun alignmentFor(name: String, stored: Boolean): Int = when {
        !stored -> 1
        name.endsWith(".so") -> ALIGN_NATIVE_LIB
        name == LSPatchLayout.ORIGINAL_APK -> ALIGN_PAGE
        else -> ALIGN_DEFAULT
    }

    /** True for JAR (v1) signature files, which no longer match once the APK changes. */
    fun isJarSignatureFile(name: String): Boolean {
        if (!name.startsWith("META-INF/") || name.indexOf('/', 9) >= 0) return false
        val upper = name.uppercase()
        return upper == "META-INF/MANIFEST.MF" ||
            listOf(".SF", ".RSA", ".DSA", ".EC").any { upper.endsWith(it) }
    }

    /** The bytes of one entry, uncompressed (small entries only, such as the manifest). */
    fun readEntry(apk: File, name: String): ByteArray? =
        java.util.zip.ZipFile(apk).use { zip -> zip.getEntry(name)?.let { e -> zip.getInputStream(e).use { it.readBytes() } } }

    /**
     * Copies [input] to [output] with [manifest] as its AndroidManifest.xml (or the original one when
     * null) and signs the result with [key]. [output] must not be [input].
     */
    fun rewrite(input: File, output: File, manifest: ByteArray?, key: ApkSigningKey) {
        require(input.canonicalFile != output.canonicalFile) { "Input and output must differ" }
        output.delete()
        RandomAccessFile(input, "r").use { inRaf ->
            val entries = readCentralDirectory(inRaf)
            if (entries.none { it.name == MANIFEST }) throw IOException("${input.name} has no $MANIFEST")
            RandomAccessFile(output, "rw").use { outRaf ->
                outRaf.setLength(0)
                val out = outRaf.channel
                val cd = java.io.ByteArrayOutputStream()
                var count = 0
                for (entry in entries) {
                    if (isJarSignatureFile(entry.name)) continue
                    val replace = entry.name == MANIFEST && manifest != null
                    val offset = out.position()
                    if (replace) {
                        val packed = deflate(manifest!!)
                        val crc = CRC32().apply { update(manifest) }.value
                        val e = entry.copy(method = 8, crc = crc, compressedSize = packed.size.toLong(), uncompressedSize = manifest.size.toLong())
                        writeLocalHeader(out, e, offset)
                        writeFully(out, ByteBuffer.wrap(packed))
                        writeCentralHeader(cd, e, offset)
                    } else {
                        writeLocalHeader(out, entry, offset)
                        copyData(inRaf.channel, dataOffset(inRaf, entry), entry.compressedSize, out)
                        writeCentralHeader(cd, entry, offset)
                    }
                    count++
                }
                if (count > 0xFFFF) throw IOException("Too many entries for a non-ZIP64 APK")
                val cdOffset = out.position()
                val cdBytes = cd.toByteArray()
                val eocd = eocd(count, cdBytes.size.toLong(), cdOffset)
                sign(outRaf, cdOffset, cdBytes, eocd, key)
            }
        }
    }

    // ------------------------------------------------------------------ signing

    private fun sign(outRaf: RandomAccessFile, cdOffset: Long, cd: ByteArray, eocd: ByteArray, key: ApkSigningKey) {
        val signer = DefaultApkSignerEngine.SignerConfig.Builder("fushicho", key.privateKey, key.certificates).build()
        val engine = DefaultApkSignerEngine.Builder(listOf(signer), MIN_SDK)
            .setV1SigningEnabled(false)
            .setV2SigningEnabled(true)
            .setV3SigningEnabled(true)
            .setOtherSignersSignaturesPreserved(false)
            .build()
        try {
            check(engine.outputJarEntries() == null) { "Unexpected JAR signing request" }
            val request = engine.outputZipSections2(
                DataSources.asDataSource(outRaf, 0, cdOffset),
                DataSources.asDataSource(ByteBuffer.wrap(cd)),
                DataSources.asDataSource(ByteBuffer.wrap(eocd)),
            ) ?: throw IOException("apksig produced no signature")
            val out = outRaf.channel
            out.position(cdOffset)
            writeFully(out, ByteBuffer.allocate(request.paddingSizeBeforeApkSigningBlock))
            val block = request.apkSigningBlock
            writeFully(out, ByteBuffer.wrap(block))
            val newCdOffset = cdOffset + request.paddingSizeBeforeApkSigningBlock + block.size
            ByteBuffer.wrap(eocd).order(ByteOrder.LITTLE_ENDIAN).putInt(16, newCdOffset.toInt())
            writeFully(out, ByteBuffer.wrap(cd))
            writeFully(out, ByteBuffer.wrap(eocd))
            request.done()
            engine.outputDone()
        } finally {
            engine.close()
        }
    }

    // ------------------------------------------------------------------ zip reading

    internal data class Entry(
        val name: String,
        val nameBytes: ByteArray,
        val versionMadeBy: Int,
        val versionNeeded: Int,
        val flags: Int,
        val method: Int,
        val time: Int,
        val date: Int,
        val crc: Long,
        val compressedSize: Long,
        val uncompressedSize: Long,
        val internalAttrs: Int,
        val externalAttrs: Long,
        val localHeaderOffset: Long,
    )

    internal fun readCentralDirectory(raf: RandomAccessFile): List<Entry> {
        val length = raf.length()
        val tailSize = minOf(length, 22L + 0xFFFF).toInt()
        val tail = ByteArray(tailSize)
        raf.seek(length - tailSize)
        raf.readFully(tail)
        val t = ByteBuffer.wrap(tail).order(ByteOrder.LITTLE_ENDIAN)
        var eocdPos = -1
        for (i in tailSize - 22 downTo 0) {
            if (t.getInt(i) == EOCD_SIG && i + 22 + (t.getShort(i + 20).toInt() and 0xFFFF) == tailSize) {
                eocdPos = i
                break
            }
        }
        if (eocdPos < 0) throw IOException("Not a zip file (no end of central directory)")
        val total = t.getShort(eocdPos + 10).toInt() and 0xFFFF
        val cdSize = t.getInt(eocdPos + 12).toLong() and 0xFFFFFFFFL
        val cdOffset = t.getInt(eocdPos + 16).toLong() and 0xFFFFFFFFL
        if (total == 0xFFFF || cdOffset == 0xFFFFFFFFL || cdSize == 0xFFFFFFFFL) throw IOException("ZIP64 APKs are not supported")
        if (cdOffset + cdSize > length) throw IOException("Broken zip (central directory out of range)")
        val cd = ByteArray(cdSize.toInt())
        raf.seek(cdOffset)
        raf.readFully(cd)
        val b = ByteBuffer.wrap(cd).order(ByteOrder.LITTLE_ENDIAN)
        val entries = ArrayList<Entry>(total)
        var p = 0
        repeat(total) {
            if (p + 46 > cd.size || b.getInt(p) != CDH_SIG) throw IOException("Broken zip (bad central directory record)")
            val nameLen = b.getShort(p + 28).toInt() and 0xFFFF
            val extraLen = b.getShort(p + 30).toInt() and 0xFFFF
            val commentLen = b.getShort(p + 32).toInt() and 0xFFFF
            if (p + 46 + nameLen > cd.size) throw IOException("Broken zip (name out of range)")
            val nameBytes = cd.copyOfRange(p + 46, p + 46 + nameLen)
            val entry = Entry(
                name = String(nameBytes, Charsets.UTF_8),
                nameBytes = nameBytes,
                versionMadeBy = b.getShort(p + 4).toInt() and 0xFFFF,
                versionNeeded = b.getShort(p + 6).toInt() and 0xFFFF,
                flags = b.getShort(p + 8).toInt() and 0xFFFF,
                method = b.getShort(p + 10).toInt() and 0xFFFF,
                time = b.getShort(p + 12).toInt() and 0xFFFF,
                date = b.getShort(p + 14).toInt() and 0xFFFF,
                crc = b.getInt(p + 16).toLong() and 0xFFFFFFFFL,
                compressedSize = b.getInt(p + 20).toLong() and 0xFFFFFFFFL,
                uncompressedSize = b.getInt(p + 24).toLong() and 0xFFFFFFFFL,
                internalAttrs = b.getShort(p + 36).toInt() and 0xFFFF,
                externalAttrs = b.getInt(p + 38).toLong() and 0xFFFFFFFFL,
                localHeaderOffset = b.getInt(p + 42).toLong() and 0xFFFFFFFFL,
            )
            if (entry.method != 0 && entry.method != 8) throw IOException("Unsupported compression in ${entry.name}")
            if (entry.compressedSize == 0xFFFFFFFFL || entry.localHeaderOffset == 0xFFFFFFFFL) throw IOException("ZIP64 APKs are not supported")
            entries += entry
            p += 46 + nameLen + extraLen + commentLen
        }
        return entries
    }

    private fun dataOffset(raf: RandomAccessFile, entry: Entry): Long {
        val header = ByteArray(30)
        raf.seek(entry.localHeaderOffset)
        raf.readFully(header)
        val h = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        if (h.getInt(0) != LFH_SIG) throw IOException("Broken zip (bad local header for ${entry.name})")
        val nameLen = h.getShort(26).toInt() and 0xFFFF
        val extraLen = h.getShort(28).toInt() and 0xFFFF
        val start = entry.localHeaderOffset + 30 + nameLen + extraLen
        if (start + entry.compressedSize > raf.length()) throw IOException("Broken zip (${entry.name} out of range)")
        return start
    }

    // ------------------------------------------------------------------ zip writing

    /** Bytes of the alignment extra field so that data after a header at [offset] is aligned. */
    internal fun alignmentExtra(offset: Long, nameLength: Int, alignment: Int): ByteArray {
        if (alignment <= 1) return ByteArray(0)
        val dataWithoutPadding = offset + 30 + nameLength + 6
        val padding = ((alignment - dataWithoutPadding % alignment) % alignment).toInt()
        return ByteBuffer.allocate(6 + padding).order(ByteOrder.LITTLE_ENDIAN).apply {
            putShort(ALIGNMENT_EXTRA_ID.toShort())
            putShort((2 + padding).toShort())
            putShort(alignment.toShort())
        }.array()
    }

    private fun writeLocalHeader(out: FileChannel, e: Entry, offset: Long) {
        val extra = alignmentExtra(offset, e.nameBytes.size, alignmentFor(e.name, e.method == 0))
        val b = ByteBuffer.allocate(30 + e.nameBytes.size + extra.size).order(ByteOrder.LITTLE_ENDIAN)
        b.putInt(LFH_SIG)
        b.putShort(e.versionNeeded.toShort())
        b.putShort((e.flags and FLAG_DATA_DESCRIPTOR.inv()).toShort())
        b.putShort(e.method.toShort())
        b.putShort(e.time.toShort())
        b.putShort(e.date.toShort())
        b.putInt(e.crc.toInt())
        b.putInt(e.compressedSize.toInt())
        b.putInt(e.uncompressedSize.toInt())
        b.putShort(e.nameBytes.size.toShort())
        b.putShort(extra.size.toShort())
        b.put(e.nameBytes)
        b.put(extra)
        b.flip()
        writeFully(out, b)
    }

    private fun writeCentralHeader(cd: java.io.ByteArrayOutputStream, e: Entry, offset: Long) {
        if (offset > 0xFFFFFFFEL) throw IOException("APK too large for a non-ZIP64 zip")
        val b = ByteBuffer.allocate(46 + e.nameBytes.size).order(ByteOrder.LITTLE_ENDIAN)
        b.putInt(CDH_SIG)
        b.putShort(e.versionMadeBy.toShort())
        b.putShort(e.versionNeeded.toShort())
        b.putShort((e.flags and FLAG_DATA_DESCRIPTOR.inv()).toShort())
        b.putShort(e.method.toShort())
        b.putShort(e.time.toShort())
        b.putShort(e.date.toShort())
        b.putInt(e.crc.toInt())
        b.putInt(e.compressedSize.toInt())
        b.putInt(e.uncompressedSize.toInt())
        b.putShort(e.nameBytes.size.toShort())
        b.putShort(0) // extra
        b.putShort(0) // comment
        b.putShort(0) // disk
        b.putShort(e.internalAttrs.toShort())
        b.putInt(e.externalAttrs.toInt())
        b.putInt(offset.toInt())
        b.put(e.nameBytes)
        cd.write(b.array())
    }

    private fun eocd(count: Int, cdSize: Long, cdOffset: Long): ByteArray {
        if (cdOffset > 0xFFFFFFFEL) throw IOException("APK too large for a non-ZIP64 zip")
        return ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(EOCD_SIG)
            putShort(0)
            putShort(0)
            putShort(count.toShort())
            putShort(count.toShort())
            putInt(cdSize.toInt())
            putInt(cdOffset.toInt())
            putShort(0)
        }.array()
    }

    private fun deflate(data: ByteArray): ByteArray {
        val deflater = Deflater(Deflater.BEST_COMPRESSION, true)
        try {
            deflater.setInput(data)
            deflater.finish()
            val out = java.io.ByteArrayOutputStream(data.size / 2 + 64)
            val buf = ByteArray(8192)
            while (!deflater.finished()) out.write(buf, 0, deflater.deflate(buf))
            return out.toByteArray()
        } finally {
            deflater.end()
        }
    }

    private fun copyData(input: FileChannel, from: Long, size: Long, out: FileChannel) {
        var done = 0L
        while (done < size) {
            val n = input.transferTo(from + done, size - done, out)
            if (n <= 0) throw IOException("Short copy")
            done += n
        }
    }

    private fun writeFully(out: FileChannel, buffer: ByteBuffer) {
        while (buffer.hasRemaining()) out.write(buffer)
    }
}
