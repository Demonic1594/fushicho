// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.math.BigInteger
import java.security.KeyStore
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Date
import java.util.TimeZone

class SigningKeyTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun createsAValidSelfSignedCertificate() {
        val key = SigningKey.loadOrCreate(File(tmp.root, "keys/signing.keystore"))
        val cert = key.certificate()
        cert.checkValidity()
        cert.verify(cert.publicKey) // self-signed with its own key
        assertEquals("SHA256withRSA", cert.sigAlgName)
        assertEquals(1, cert.version)
        assertTrue(cert.subjectX500Principal.name, cert.subjectX500Principal.name.contains("CN=Fushicho Patch Key"))
        assertEquals(cert.subjectX500Principal, cert.issuerX500Principal)
        assertTrue(cert.serialNumber > BigInteger.ZERO)
        assertEquals(64, key.certificateSha256().length)
    }

    @Test fun keystoreLoadsTheWayLSPatchLoadsIt() {
        val key = SigningKey.loadOrCreate(File(tmp.root, "k.keystore"))
        // Same calls as org.lsposed.patch.KeystoreSpec.load + ApkPatcher.registerSigner.
        val ks = KeyStore.getInstance(KeyStore.getDefaultType())
        key.keystore.inputStream().use { ks.load(it, key.password.toCharArray()) }
        val entry = ks.getEntry(key.alias, KeyStore.PasswordProtection(key.password.toCharArray())) as KeyStore.PrivateKeyEntry
        @Suppress("UNCHECKED_CAST")
        val chain = entry.certificateChain as Array<X509Certificate> // LSPatch casts to X509Certificate[]
        assertEquals(1, chain.size)
        assertEquals("RSA", entry.privateKey.algorithm)
    }

    @Test fun reloadKeepsTheSameKeyAndFreshInstallsDiffer() {
        val file = File(tmp.root, "k.keystore")
        val first = SigningKey.loadOrCreate(file)
        val again = SigningKey.loadOrCreate(file)
        assertArrayEquals(first.certificate().encoded, again.certificate().encoded)
        val other = SigningKey.loadOrCreate(File(tmp.root, "other.keystore"))
        assertNotEquals(first.certificateSha256(), other.certificateSha256())
    }

    @Test fun missingPasswordFileIsRefusedInsteadOfReplacingTheKey() {
        val file = File(tmp.root, "k.keystore")
        SigningKey.loadOrCreate(file)
        val before = file.readBytes()
        val passwordFile = File(file.path + ".password")
        assertTrue(passwordFile.delete())
        val error = runCatching { SigningKey.loadOrCreate(file) }.exceptionOrNull()
        assertTrue(error is java.io.IOException)
        assertTrue(error!!.message!!, error.message!!.contains("password file"))
        assertArrayEquals(before, file.readBytes()) // the key is untouched
        assertTrue(!passwordFile.exists())
    }

    @Test fun damagedPasswordFileFailsLoudly() {
        val file = File(tmp.root, "k.keystore")
        SigningKey.loadOrCreate(file)
        File(file.path + ".password").writeText("wrong")
        assertTrue(runCatching { SigningKey.loadOrCreate(file) }.isFailure)
    }

    @Test fun startingOverNeedsBothFilesGone() {
        val file = File(tmp.root, "k.keystore")
        val firstSha = SigningKey.loadOrCreate(file).certificateSha256()
        File(file.path + ".password").delete()
        assertTrue(runCatching { SigningKey.loadOrCreate(file) }.isFailure)
        // Only once the keystore itself is gone is a new key generated.
        file.delete()
        val second = SigningKey.loadOrCreate(file)
        assertNotEquals(firstSha, second.certificateSha256())
        assertEquals(second.certificateSha256(), SigningKey.loadOrCreate(file).certificateSha256())
    }

    @Test fun timesUseUtcTimeBefore2050AndGeneralizedAfter() {
        val f = SimpleDateFormat("yyyy-MM-dd HH:mm:ss").apply { timeZone = TimeZone.getTimeZone("UTC") }
        val t2049 = SelfSignedCertificate.time(f.parse("2049-12-31 23:59:59"))
        assertEquals(0x17, t2049[0].toInt())
        assertEquals("491231235959Z", String(t2049, 2, t2049.size - 2))
        val t2050 = SelfSignedCertificate.time(f.parse("2050-01-01 00:00:00"))
        assertEquals(0x18, t2050[0].toInt())
        assertEquals("20500101000000Z", String(t2050, 2, t2050.size - 2))
    }

    @Test fun certificateValidPast2050() {
        // Created in 2030 -> notAfter 2060, which needs GeneralizedTime.
        val now = SimpleDateFormat("yyyy-MM-dd").apply { timeZone = TimeZone.getTimeZone("UTC") }.parse("2030-06-01")
        val key = SigningKey.loadOrCreate(File(tmp.root, "future.keystore"), now = now)
        val cert = key.certificate()
        cert.checkValidity(Date(now.time + 1000))
        assertEquals(2060, cert.notAfter.let { java.util.Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { time = it }.get(java.util.Calendar.YEAR) })
    }

    @Test fun derEncodingDetails() {
        // sha256WithRSAEncryption, a well-known encoding.
        val oid = SelfSignedCertificate.oid(intArrayOf(1, 2, 840, 113549, 1, 1, 11))
        assertEquals("06092a864886f70d01010b", oid.joinToString("") { "%02x".format(it) })
        assertEquals(listOf(0x30, 0x81, 200), SelfSignedCertificate.tlv(0x30, ByteArray(200)).take(3).map { it.toInt() and 0xff })
        assertEquals(listOf(0x04, 0x82, 0x01, 0x2c), SelfSignedCertificate.tlv(0x04, ByteArray(300)).take(4).map { it.toInt() and 0xff })
        assertTrue(runCatching { SelfSignedCertificate.encodeName("XX=1") }.isFailure)
        assertTrue(runCatching { SelfSignedCertificate.encodeName("") }.isFailure)
    }
}
