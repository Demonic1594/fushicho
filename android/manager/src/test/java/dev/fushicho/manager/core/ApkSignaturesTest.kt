// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.ApkSigner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.RandomAccessFile
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Date

/** Split APKs are checked with apksig, because Android's getPackageArchiveInfo only parses base APKs. */
class ApkSignaturesTest {
    @get:Rule val tmp = TemporaryFolder()
    private val random = SecureRandom()

    private class Signer(val config: ApkSigner.SignerConfig, val cert: X509Certificate)

    private fun signer(name: String): Signer {
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, random) }.generateKeyPair()
        val cert = SelfSignedCertificate.create(pair, "CN=$name", Date(), random)
        return Signer(ApkSigner.SignerConfig.Builder(name, pair.private, listOf(cert)).build(), cert)
    }

    /** A split-like APK (no dex) signed with v2 and v3 only, like Play's config splits. */
    private fun signedSplit(name: String, signer: Signer): File {
        val unsigned = TestZips.apk(File(tmp.root, "$name.unsigned"), withDex = false, extra = mapOf("lib/arm64-v8a/libx.so" to ByteArray(4096) { it.toByte() }))
        val out = File(tmp.root, name)
        ApkSigner.Builder(listOf(signer.config))
            .setInputApk(unsigned)
            .setOutputApk(out)
            .setMinSdkVersion(28)
            .setV1SigningEnabled(false)
            .setV2SigningEnabled(true)
            .setV3SigningEnabled(true)
            .build()
            .sign()
        return out
    }

    @Test fun readsTheSignerOfASplit() {
        val discord = signer("discord")
        val split = signedSplit("split_config.arm64_v8a.apk", discord)
        assertEquals(setOf(Checksums.sha256(discord.cert.encoded)), ApkSignatures.verifiedSigners(split, 35))
    }

    /** Android 9 and 10 report no signer for an APK file, which made the manager refuse to update its own patched Discord. */
    @Test fun theBaseSignerIsReadWithoutAndroidsHelp() {
        val discord = signer("discord")
        val known = setOf(Checksums.sha256(discord.cert.encoded))
        val base = signedSplit("base.apk", discord)
        assertTrue(SignerChecks.check(known, ApkSignatures.baseSigners(emptySet(), base, 28)).confirmed)
        // Android's answer counts when there is one, and an unsigned file stays unsigned.
        assertEquals(setOf("ab".repeat(32)), ApkSignatures.baseSigners(setOf("ab".repeat(32)), base, 35))
        assertTrue(ApkSignatures.baseSigners(emptySet(), TestZips.apk(File(tmp.root, "plain.apk")), 28).isEmpty())
        val foreign = ApkSignatures.baseSigners(emptySet(), signedSplit("other.apk", signer("other")), 29)
        assertTrue(SignerChecks.check(known, foreign) is SignerVerdict.Reject)
    }

    @Test fun anotherSignerIsSeenAndCaughtBySplitProblem() {
        val discord = signer("discord")
        val other = signer("other")
        val base = ApkSignatures.verifiedSigners(signedSplit("base.apk", discord), 35)
        val foreign = ApkSignatures.verifiedSigners(signedSplit("split_config.en.apk", other), 35)
        assertTrue(foreign.isNotEmpty())
        assertNotEquals(base, foreign)
        assertTrue(SignerChecks.splitProblem(base, mapOf("split_config.en.apk" to foreign))!!.contains("split_config.en.apk"))
    }

    @Test fun modifiedOrUnsignedSplitsAreNotVerified() {
        val split = signedSplit("split_config.arm64_v8a.apk", signer("discord"))
        // Change one byte of the stored native library: the v2/v3 digest no longer matches.
        RandomAccessFile(split, "rw").use { f ->
            f.seek(200)
            val b = f.read()
            f.seek(200)
            f.write(b xor 0xff)
        }
        assertTrue(ApkSignatures.verifiedSigners(split, 35).isEmpty())
        val unsigned = TestZips.apk(File(tmp.root, "unsigned.apk"), withDex = false)
        assertTrue(ApkSignatures.verifiedSigners(unsigned, 35).isEmpty())
        assertTrue(ApkSignatures.verifiedSigners(File(tmp.root, "missing.apk"), 35).isEmpty())
        assertFalse(ApkSignatures.verifiedSigners(signedSplit("ok.apk", signer("discord")), 28).isEmpty())
    }
}
