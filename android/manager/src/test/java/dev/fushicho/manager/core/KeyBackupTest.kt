// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.ByteBuffer
import java.security.SecureRandom

class KeyBackupTest {
    @get:Rule val tmp = TemporaryFolder()

    // The lowest accepted count keeps the tests quick; one test uses the default.
    private val fast = KeyBackup.MIN_ITERATIONS

    private fun newKey(name: String = "k.keystore") = SigningKey.loadOrCreate(File(tmp.root, name))

    private fun failure(block: () -> Unit): KeyBackup.Failure {
        try {
            block()
        } catch (e: KeyBackup.Failure) {
            return e
        }
        fail("expected KeyBackup.Failure")
        throw AssertionError()
    }

    @Test fun roundTripKeepsTheKeyAndCertificate() {
        val key = newKey()
        val file = KeyBackup.encrypt(key.apkSigner(), "correct horse".toCharArray(), iterations = fast)
        val back = KeyBackup.decrypt(file, "correct horse".toCharArray())
        assertArrayEquals(key.certificate().encoded, back.certificates.single().encoded)
        assertArrayEquals(key.apkSigner().privateKey.encoded, back.privateKey.encoded)
        assertEquals(key.certificateSha256(), KeyBackup.fingerprint(back))
    }

    @Test fun defaultIterationCountRoundTrips() {
        val key = newKey()
        val file = KeyBackup.encrypt(key.apkSigner(), "a long passphrase".toCharArray())
        val header = KeyBackup.readHeader(file)
        assertEquals(KeyBackup.DEFAULT_ITERATIONS, header.iterations)
        assertTrue(KeyBackup.DEFAULT_ITERATIONS >= 600_000)
        assertEquals(key.certificateSha256(), KeyBackup.fingerprint(KeyBackup.decrypt(file, "a long passphrase".toCharArray())))
    }

    @Test fun headerIsVersionedAndReadableWithoutThePassword() {
        val file = KeyBackup.encrypt(newKey().apkSigner(), "password1".toCharArray(), iterations = fast)
        assertArrayEquals("FUSHIKEY".toByteArray(), file.copyOfRange(0, 8))
        assertEquals(1, file[8].toInt())
        assertEquals(KeyBackup.KDF_PBKDF2_SHA256, file[9].toInt())
        assertEquals(fast, ByteBuffer.wrap(file, 10, 4).int)
        val header = KeyBackup.readHeader(file)
        assertEquals(1, header.version)
        assertEquals(fast, header.iterations)
        assertTrue(file.size < KeyBackup.MAX_FILE_BYTES)
    }

    @Test fun eachBackupUsesFreshSaltAndNonce() {
        val key = newKey().apkSigner()
        val a = KeyBackup.encrypt(key, "password1".toCharArray(), iterations = fast)
        val b = KeyBackup.encrypt(key, "password1".toCharArray(), iterations = fast)
        assertFalse(a.copyOfRange(14, KeyBackup.HEADER_BYTES).contentEquals(b.copyOfRange(14, KeyBackup.HEADER_BYTES)))
        assertFalse(a.copyOfRange(KeyBackup.HEADER_BYTES, a.size).contentEquals(b.copyOfRange(KeyBackup.HEADER_BYTES, b.size)))
    }

    @Test fun theKeyIsNotInTheFileInTheClear() {
        val signer = newKey().apkSigner()
        val file = KeyBackup.encrypt(signer, "password1".toCharArray(), iterations = fast)
        val pkcs8 = signer.privateKey.encoded
        val cert = signer.certificates.first().encoded
        // No 32-byte window of the private key or the certificate appears in the file.
        for (secret in listOf(pkcs8, cert)) {
            for (start in 0..secret.size - 32 step 16) {
                val window = secret.copyOfRange(start, start + 32)
                assertFalse(indexOf(file, window) >= 0)
            }
        }
    }

    @Test fun wrongPasswordIsRefused() {
        val file = KeyBackup.encrypt(newKey().apkSigner(), "password1".toCharArray(), iterations = fast)
        val e = failure { KeyBackup.decrypt(file, "password2".toCharArray()) }
        assertEquals(KeyBackup.Problem.WRONG_PASSWORD, e.problem)
        assertFalse(e.message!!.contains("password1"))
        assertEquals(KeyBackup.Problem.WRONG_PASSWORD, failure { KeyBackup.decrypt(file, CharArray(0)) }.problem)
    }

    @Test fun damagedFilesAreRefused() {
        val file = KeyBackup.encrypt(newKey().apkSigner(), "password1".toCharArray(), iterations = fast)

        // A changed byte in the encrypted part or in the salt: AES-GCM can't tell that from a wrong password.
        for (offset in listOf(file.size - 1, KeyBackup.HEADER_BYTES + 5, 20)) {
            val bad = file.copyOf().also { it[offset] = (it[offset].toInt() xor 0x01).toByte() }
            assertEquals("offset $offset", KeyBackup.Problem.WRONG_PASSWORD, failure { KeyBackup.decrypt(bad, "password1".toCharArray()) }.problem)
        }
        // Cut short.
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.decrypt(file.copyOf(30), "password1".toCharArray()) }.problem)
        assertEquals(KeyBackup.Problem.WRONG_PASSWORD, failure { KeyBackup.decrypt(file.copyOf(file.size - 3), "password1".toCharArray()) }.problem)
        // Iteration count changed to something out of range.
        val slow = file.copyOf().also { ByteBuffer.wrap(it).putInt(10, Int.MAX_VALUE) }
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.readHeader(slow) }.problem)
        val weak = file.copyOf().also { ByteBuffer.wrap(it).putInt(10, 1000) }
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.readHeader(weak) }.problem)
        // Iteration count changed within range: the header is authenticated, so it fails too.
        val other = file.copyOf().also { ByteBuffer.wrap(it).putInt(10, fast + 1) }
        assertEquals(KeyBackup.Problem.WRONG_PASSWORD, failure { KeyBackup.decrypt(other, "password1".toCharArray()) }.problem)
        // Unknown key derivation.
        val kdf = file.copyOf().also { it[9] = 7 }
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.readHeader(kdf) }.problem)
        // Too big.
        val big = file.copyOf(KeyBackup.MAX_FILE_BYTES + 1)
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.readHeader(big) }.problem)
    }

    @Test fun versionHeaderIsChecked() {
        val file = KeyBackup.encrypt(newKey().apkSigner(), "password1".toCharArray(), iterations = fast)
        val newer = file.copyOf().also { it[8] = 2 }
        val e = failure { KeyBackup.decrypt(newer, "password1".toCharArray()) }
        assertEquals(KeyBackup.Problem.NEWER_VERSION, e.problem)
        assertTrue(e.message!!, e.message!!.contains("newer"))
        val zero = file.copyOf().also { it[8] = 0 }
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.readHeader(zero) }.problem)
    }

    @Test fun otherFilesAreNotBackups() {
        assertEquals(KeyBackup.Problem.NOT_A_BACKUP, failure { KeyBackup.readHeader(ByteArray(0)) }.problem)
        assertEquals(KeyBackup.Problem.NOT_A_BACKUP, failure { KeyBackup.readHeader("PK\u0003\u0004 a zip".toByteArray()) }.problem)
        // A raw keystore file is not accepted as a backup.
        val key = newKey()
        assertEquals(KeyBackup.Problem.NOT_A_BACKUP, failure { KeyBackup.readHeader(key.keystore.readBytes()) }.problem)
    }

    @Test fun aKeyThatDoesNotMatchItsCertificateIsRefused() {
        val a = newKey("a.keystore").apkSigner()
        val b = newKey("b.keystore").apkSigner()
        val mixed = ApkSigningKey(a.privateKey, b.certificates)
        val file = KeyBackup.encrypt(mixed, "password1".toCharArray(), iterations = fast)
        assertEquals(KeyBackup.Problem.DAMAGED, failure { KeyBackup.decrypt(file, "password1".toCharArray()) }.problem)
    }

    @Test fun passwordRules() {
        assertNull(KeyBackup.passwordProblem("12345678".toCharArray(), "12345678".toCharArray()))
        assertTrue(KeyBackup.passwordProblem("1234567".toCharArray(), "1234567".toCharArray())!!.contains("8"))
        assertTrue(KeyBackup.passwordProblem("12345678".toCharArray(), "12345679".toCharArray())!!.contains("different"))
        assertTrue(KeyBackup.passwordProblem("        ".toCharArray(), "        ".toCharArray()) != null)
        val chars = "secret".toCharArray()
        KeyBackup.wipe(chars)
        assertTrue(chars.all { it == '\u0000' })
        assertEquals("fushicho-signing-key-2026-01-05.fushichokey", KeyBackup.fileName(2026, 1, 5))
        assertEquals("AB:CD:01", KeyBackup.spaced("abcd01"))
    }

    @Test fun restoreReplacesTheKeyAndKeepsTheKeystorePassword() {
        val current = newKey("signing.keystore")
        val password = File(current.keystore.path + ".password").readText()
        val oldSha = current.certificateSha256()
        val other = newKey("other.keystore")
        val file = KeyBackup.encrypt(other.apkSigner(), "password1".toCharArray(), iterations = fast)
        val restored = SigningKey.replace(current.keystore, KeyBackup.decrypt(file, "password1".toCharArray()))
        assertEquals(other.certificateSha256(), restored.certificateSha256())
        assertEquals(password, File(current.keystore.path + ".password").readText())
        // The manager loads it the usual way and can sign with it.
        val loaded = SigningKey.loadOrCreate(current.keystore)
        assertEquals(other.certificateSha256(), loaded.certificateSha256())
        assertArrayEquals(other.apkSigner().privateKey.encoded, loaded.apkSigner().privateKey.encoded)
        assertNotEquals(oldSha, loaded.certificateSha256())
        assertFalse(File(current.keystore.path + ".tmp").exists())
    }

    @Test fun restoreOnAFreshManagerCreatesBothFiles() {
        val source = newKey("source.keystore")
        val target = File(tmp.root, "fresh/signing.keystore")
        assertNull(SigningKey.loadExisting(target))
        assertFalse(target.exists()) // loadExisting never creates a key
        SigningKey.replace(target, source.apkSigner(), random = SecureRandom())
        assertEquals(source.certificateSha256(), SigningKey.loadExisting(target)!!.certificateSha256())
        assertTrue(File(target.path + ".password").isFile)
    }

    @Test fun aRestoreThatCannotWriteLeavesTheCurrentKeyAndPasswordAsTheyWere() {
        val current = newKey("signing.keystore")
        val before = current.keystore.readBytes()
        val passwordBefore = File(current.keystore.path + ".password").readText()
        // The staging file can't be written (a folder is in its place).
        File(current.keystore.path + ".tmp").mkdirs()
        assertTrue(runCatching { SigningKey.replace(current.keystore, newKey("x.keystore").apkSigner()) }.isFailure)
        assertArrayEquals(before, current.keystore.readBytes())
        assertEquals(passwordBefore, File(current.keystore.path + ".password").readText())
        assertEquals(current.certificateSha256(), SigningKey.loadOrCreate(current.keystore).certificateSha256())
    }

    @Test fun restoreRefusesAKeystoreWithoutItsPassword() {
        val current = newKey("signing.keystore")
        val before = current.keystore.readBytes()
        File(current.keystore.path + ".password").delete()
        assertTrue(runCatching { SigningKey.replace(current.keystore, newKey("x.keystore").apkSigner()) }.isFailure)
        assertArrayEquals(before, current.keystore.readBytes())
    }

    private fun indexOf(haystack: ByteArray, needle: ByteArray): Int {
        outer@ for (i in 0..haystack.size - needle.size) {
            for (j in needle.indices) if (haystack[i + j] != needle[j]) continue@outer
            return i
        }
        return -1
    }
}
