// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.ApkSigner
import com.android.apksig.ApkVerifier
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.util.Date
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

class ApkRewriteTest {
    @get:Rule val tmp = TemporaryFolder()
    private val random = SecureRandom()

    private fun key(name: String): ApkSigningKey {
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, random) }.generateKeyPair()
        return ApkSigningKey(pair.private, listOf(SelfSignedCertificate.create(pair, "CN=$name", Date(), random)))
    }

    private val contents = linkedMapOf(
        "AndroidManifest.xml" to TestManifests.discordBase(),
        "classes.dex" to ByteArray(5000) { (it % 7).toByte() },
        "resources.arsc" to ByteArray(1234) { (it * 3).toByte() },
        "lib/arm64-v8a/libdiscord.so" to ByteArray(9000) { it.toByte() },
        "assets/lspatch/so/arm64-v8a/liblspatch.so" to ByteArray(3000) { (it + 1).toByte() },
        LSPatchLayout.ORIGINAL_APK to ByteArray(7000) { (it / 3).toByte() },
        "res/raw/odd_name.bin" to ByteArray(3) { 1 },
        "META-INF/CERT.RSA" to "old signature".toByteArray(),
        "META-INF/CERT.SF" to "old signature".toByteArray(),
        "META-INF/MANIFEST.MF" to "Manifest-Version: 1.0\n".toByteArray(),
        "META-INF/services/x.Y" to "kept".toByteArray(),
    )
    private val stored = setOf("resources.arsc", "lib/arm64-v8a/libdiscord.so", "assets/lspatch/so/arm64-v8a/liblspatch.so",
        LSPatchLayout.ORIGINAL_APK, "res/raw/odd_name.bin")

    /** An LSPatch-like output: some entries stored, the rest deflated, signed (v2) with another key. */
    private fun input(): File {
        val unsigned = File(tmp.root, "in.unsigned.apk")
        ZipOutputStream(unsigned.outputStream()).use { zip ->
            for ((name, data) in contents) {
                val e = ZipEntry(name)
                if (name in stored) {
                    e.method = ZipEntry.STORED
                    e.size = data.size.toLong()
                    e.compressedSize = data.size.toLong()
                    e.crc = CRC32().apply { update(data) }.value
                }
                zip.putNextEntry(e)
                zip.write(data)
                zip.closeEntry()
            }
        }
        val other = key("lspatch")
        val signed = File(tmp.root, "in.apk")
        ApkSigner.Builder(listOf(ApkSigner.SignerConfig.Builder("x", other.privateKey, other.certificates).build()))
            .setInputApk(unsigned).setOutputApk(signed).setMinSdkVersion(28)
            .setV1SigningEnabled(false).setV2SigningEnabled(true).setV3SigningEnabled(false)
            .build().sign()
        return signed
    }

    private fun dataOffsets(apk: File): Map<String, Long> = RandomAccessFile(apk, "r").use { raf ->
        ApkRewriter.readCentralDirectory(raf).associate { e ->
            val h = ByteArray(30)
            raf.seek(e.localHeaderOffset)
            raf.readFully(h)
            val b = ByteBuffer.wrap(h).order(ByteOrder.LITTLE_ENDIAN)
            e.name to e.localHeaderOffset + 30 + (b.getShort(26).toInt() and 0xFFFF) + (b.getShort(28).toInt() and 0xFFFF)
        }
    }

    @Test fun rewritesTheManifestKeepsEverythingElseAndSignsWithV2AndV3() {
        val input = input()
        val ours = key("fushicho")
        val manifest = ManifestRewriter.rewrite(ApkRewriter.readEntry(input, "AndroidManifest.xml")!!,
            ManifestEdit(newPackage = "dev.fushicho.discord", label = "Fushicho")).bytes
        val output = File(tmp.root, "out.apk")
        ApkRewriter.rewrite(input, output, manifest, ours)

        val result = ApkVerifier.Builder(output).setMinCheckedPlatformVersion(28).build().verify()
        assertTrue(result.errors.toString(), result.isVerified)
        // Android 9+ (the manager's minimum) checks v3; v2 is there too, for tools and older checks.
        assertTrue(result.isVerifiedUsingV3Scheme)
        val v2 = ApkVerifier.Builder(output).setMinCheckedPlatformVersion(24).setMaxCheckedPlatformVersion(27).build().verify()
        assertTrue(v2.errors.toString(), v2.isVerified && v2.isVerifiedUsingV2Scheme)
        assertEquals(listOf(ours.certificates.single()), result.signerCertificates)
        assertEquals(setOf(Checksums.sha256(ours.certificates.single().encoded)), ApkSignatures.verifiedSigners(output, 35))

        ZipFile(output).use { zip ->
            assertArrayEquals(manifest, zip.getInputStream(zip.getEntry("AndroidManifest.xml")).readBytes())
            for ((name, data) in contents) {
                if (name == "AndroidManifest.xml") continue
                if (ApkRewriter.isJarSignatureFile(name)) {
                    assertNull(name, zip.getEntry(name))
                    continue
                }
                assertArrayEquals(name, data, zip.getInputStream(zip.getEntry(name)).readBytes())
                assertEquals(name, if (name in stored) ZipEntry.STORED else ZipEntry.DEFLATED, zip.getEntry(name).method)
            }
        }
        assertEquals("dev.fushicho.discord", ManifestRewriter.packageOf(ApkRewriter.readEntry(output, "AndroidManifest.xml")!!))

        val offsets = dataOffsets(output)
        assertEquals(0L, offsets.getValue("lib/arm64-v8a/libdiscord.so") % 16384)
        assertEquals(0L, offsets.getValue("assets/lspatch/so/arm64-v8a/liblspatch.so") % 16384)
        assertEquals(0L, offsets.getValue(LSPatchLayout.ORIGINAL_APK) % 4096)
        assertEquals(0L, offsets.getValue("resources.arsc") % 4)
        assertEquals(0L, offsets.getValue("res/raw/odd_name.bin") % 4)
    }

    @Test fun keepingTheManifestStillResigns() {
        val input = input()
        val ours = key("fushicho")
        val output = File(tmp.root, "same.apk")
        ApkRewriter.rewrite(input, output, null, ours)
        assertEquals(setOf(Checksums.sha256(ours.certificates.single().encoded)), ApkSignatures.verifiedSigners(output, 28))
        assertArrayEquals(contents["AndroidManifest.xml"], ApkRewriter.readEntry(output, "AndroidManifest.xml"))
    }

    @Test fun rules() {
        assertEquals(1, ApkRewriter.alignmentFor("classes.dex", stored = false))
        assertEquals(4, ApkRewriter.alignmentFor("resources.arsc", stored = true))
        assertEquals(16384, ApkRewriter.alignmentFor("lib/x86/liba.so", stored = true))
        assertEquals(4096, ApkRewriter.alignmentFor(LSPatchLayout.ORIGINAL_APK, stored = true))
        assertTrue(ApkRewriter.isJarSignatureFile("META-INF/MANIFEST.MF"))
        assertTrue(ApkRewriter.isJarSignatureFile("META-INF/KEY0.ec"))
        assertFalse(ApkRewriter.isJarSignatureFile("META-INF/services/x.RSA"))
        assertFalse(ApkRewriter.isJarSignatureFile("assets/CERT.RSA"))
        for (offset in 0L until 40L) {
            val extra = ApkRewriter.alignmentExtra(offset, 13, 4096)
            assertEquals(0L, (offset + 30 + 13 + extra.size) % 4096)
        }
        assertEquals(0, ApkRewriter.alignmentExtra(5, 3, 1).size)
    }

    @Test fun refusesNonZipFiles() {
        val bad = File(tmp.root, "bad.apk").apply { writeText("nope") }
        try {
            ApkRewriter.rewrite(bad, File(tmp.root, "x.apk"), null, key("k"))
            throw AssertionError("expected an IOException")
        } catch (e: java.io.IOException) {
            // expected
        }
    }
}
