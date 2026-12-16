// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * A password-protected backup file of the manager's signing key (Settings › Back up signing key).
 * Only standard JCA algorithms, available on every Android the manager supports (9+):
 *
 * ```
 * offset  size  field
 *      0     8  magic "FUSHIKEY"
 *      8     1  format version (1)
 *      9     1  key derivation (1 = PBKDF2WithHmacSHA256)
 *     10     4  iterations, big-endian
 *     14    16  salt (random per file)
 *     30    12  AES-GCM nonce (random per file)
 *     42     …  AES-256-GCM ciphertext with its 16-byte tag; the 42 header bytes are its
 *               associated data, so changing any of them makes the file fail to open
 * ```
 *
 * The encrypted part holds the key algorithm, the PKCS#8 private key and the certificate chain
 * (DER), not a keystore file: Android's default keystore type (BKS) differs from desktop Java's
 * (PKCS12), and a restore writes a fresh keystore of the phone's own type ([SigningKey.replace]).
 *
 * The password and the decrypted key bytes are never logged or written anywhere else; char and
 * byte arrays that held them are cleared after use.
 */
object KeyBackup {
    val MAGIC: ByteArray = "FUSHIKEY".toByteArray(Charsets.US_ASCII)
    const val VERSION = 1
    const val KDF_PBKDF2_SHA256 = 1

    /** OWASP's 2023 figure for PBKDF2-HMAC-SHA256. About a second on a mid-range phone. */
    const val DEFAULT_ITERATIONS = 600_000

    /** A file asking for fewer rounds is refused (a weaker file is not accepted silently). */
    const val MIN_ITERATIONS = 100_000

    /** A file asking for more is refused, so a damaged count can't hang the phone. */
    const val MAX_ITERATIONS = 10_000_000

    const val MIN_PASSWORD_LENGTH = 8

    /** A backup is about 2 KB; anything this big is not one. */
    const val MAX_FILE_BYTES = 64 * 1024

    const val FILE_EXTENSION = ".fushichokey"
    const val MIME_TYPE = "application/octet-stream"

    private const val SALT_BYTES = 16
    private const val NONCE_BYTES = 12
    private const val TAG_BITS = 128
    const val HEADER_BYTES = 8 + 1 + 1 + 4 + SALT_BYTES + NONCE_BYTES

    private const val MAX_CERTIFICATES = 8
    private const val MAX_FIELD_BYTES = 16 * 1024

    enum class Problem {
        /** The file doesn't start with the backup header at all. */
        NOT_A_BACKUP,

        /** Made by a newer manager with a format this one doesn't know. */
        NEWER_VERSION,

        /** The header is broken or the file is cut short. */
        DAMAGED,

        /** AES-GCM refused it: the password is wrong, or the encrypted part was changed. */
        WRONG_PASSWORD,
    }

    class Failure(val problem: Problem, message: String) : IOException(message)

    /** What [readHeader] finds before any password is needed. */
    class Header(val version: Int, val iterations: Int, internal val salt: ByteArray, internal val nonce: ByteArray, internal val bytes: ByteArray)

    /** Null when [password] can protect a backup, otherwise what to tell the user. */
    fun passwordProblem(password: CharArray, repeat: CharArray): String? = when {
        password.size < MIN_PASSWORD_LENGTH -> "Use at least $MIN_PASSWORD_LENGTH characters."
        password.all { it.isWhitespace() } -> "The password can't be only spaces."
        !password.contentEquals(repeat) -> "The two passwords are different."
        else -> null
    }

    /** "fushicho-signing-key-2026-12-16.fushichokey" */
    fun fileName(year: Int, month: Int, day: Int): String =
        "fushicho-signing-key-%04d-%02d-%02d%s".format(java.util.Locale.ROOT, year, month, day, FILE_EXTENSION)

    /**
     * Encrypts [key] with [password]. [password] is not cleared here: the caller owns it and clears
     * it ([wipe]) once it is done.
     */
    fun encrypt(
        key: ApkSigningKey,
        password: CharArray,
        random: SecureRandom = SecureRandom(),
        iterations: Int = DEFAULT_ITERATIONS,
    ): ByteArray {
        require(iterations in MIN_ITERATIONS..MAX_ITERATIONS) { "iterations out of range" }
        require(key.certificates.isNotEmpty()) { "no certificate" }
        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        val header = ByteBuffer.allocate(HEADER_BYTES)
            .put(MAGIC).put(VERSION.toByte()).put(KDF_PBKDF2_SHA256.toByte()).putInt(iterations).put(salt).put(nonce)
            .array()
        val plain = encodePayload(key)
        try {
            val cipher = cipher(Cipher.ENCRYPT_MODE, password, salt, nonce, iterations)
            cipher.updateAAD(header)
            return header + cipher.doFinal(plain)
        } finally {
            plain.fill(0)
        }
    }

    /** Checks the parts of [file] that need no password. Throws [Failure]. */
    fun readHeader(file: ByteArray): Header {
        if (file.size < MAGIC.size || !file.copyOfRange(0, MAGIC.size).contentEquals(MAGIC)) {
            throw Failure(Problem.NOT_A_BACKUP, "This isn't a Fushicho signing key backup.")
        }
        if (file.size < MAGIC.size + 1) throw Failure(Problem.DAMAGED, "The backup file is damaged (it is cut short).")
        val version = file[MAGIC.size].toInt() and 0xff
        if (version != VERSION) {
            throw if (version > VERSION) Failure(Problem.NEWER_VERSION,
                "This backup was made by a newer Fushicho Manager (format $version). Update the manager, then try again.")
            else Failure(Problem.DAMAGED, "The backup file is damaged (unknown format $version).")
        }
        if (file.size > MAX_FILE_BYTES) throw Failure(Problem.DAMAGED, "The file is too big to be a signing key backup.")
        // Header plus at least the GCM tag.
        if (file.size < HEADER_BYTES + TAG_BITS / 8) throw Failure(Problem.DAMAGED, "The backup file is damaged (it is cut short).")
        val b = ByteBuffer.wrap(file, 0, HEADER_BYTES)
        b.position(MAGIC.size + 1)
        val kdf = b.get().toInt() and 0xff
        if (kdf != KDF_PBKDF2_SHA256) throw Failure(Problem.DAMAGED, "The backup file is damaged (unknown key derivation $kdf).")
        val iterations = b.int
        if (iterations !in MIN_ITERATIONS..MAX_ITERATIONS) {
            throw Failure(Problem.DAMAGED, "The backup file is damaged (iteration count $iterations is out of range).")
        }
        val salt = ByteArray(SALT_BYTES).also { b.get(it) }
        val nonce = ByteArray(NONCE_BYTES).also { b.get(it) }
        return Header(version, iterations, salt, nonce, file.copyOfRange(0, HEADER_BYTES))
    }

    /**
     * Opens [file] with [password] and checks that the private key belongs to its certificate.
     * Throws [Failure]; a wrong password and a changed encrypted part look the same to AES-GCM, so
     * both are [Problem.WRONG_PASSWORD]. [password] is not cleared here.
     */
    fun decrypt(file: ByteArray, password: CharArray): ApkSigningKey {
        val header = readHeader(file)
        val plain = try {
            val cipher = cipher(Cipher.DECRYPT_MODE, password, header.salt, header.nonce, header.iterations)
            cipher.updateAAD(header.bytes)
            cipher.doFinal(file, HEADER_BYTES, file.size - HEADER_BYTES)
        } catch (e: AEADBadTagException) {
            throw Failure(Problem.WRONG_PASSWORD, "Wrong password, or the backup file is damaged.")
        } catch (e: GeneralSecurityException) {
            throw Failure(Problem.WRONG_PASSWORD, "Wrong password, or the backup file is damaged.")
        }
        try {
            val key = try {
                decodePayload(plain)
            } catch (e: Failure) {
                throw e
            } catch (e: Exception) {
                throw Failure(Problem.DAMAGED, "The backup file is damaged (its key can't be read).")
            }
            if (!matches(key)) throw Failure(Problem.DAMAGED, "The backup file is damaged (the key doesn't match its certificate).")
            return key
        } finally {
            plain.fill(0)
        }
    }

    /** Clears a password or key buffer. */
    fun wipe(chars: CharArray?) { chars?.fill('\u0000') }

    /** Lower-case hex SHA-256 of [key]'s signing certificate, as Android and the release notes show it. */
    fun fingerprint(key: ApkSigningKey): String = Checksums.sha256(key.certificates.first().encoded)

    /** "AB:CD:…" in groups, easier to compare by eye. */
    fun spaced(sha256: String): String = sha256.uppercase().chunked(2).joinToString(":")

    // ------------------------------------------------------------ internals

    private fun cipher(mode: Int, password: CharArray, salt: ByteArray, nonce: ByteArray, iterations: Int): Cipher {
        val spec = PBEKeySpec(password, salt, iterations, 256)
        val raw = try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
        try {
            return Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(mode, SecretKeySpec(raw, "AES"), GCMParameterSpec(TAG_BITS, nonce))
            }
        } finally {
            raw.fill(0) // SecretKeySpec keeps its own copy, which the GC collects with the Cipher
        }
    }

    private fun encodePayload(key: ApkSigningKey): ByteArray {
        val pkcs8 = key.privateKey.encoded ?: throw IOException("The private key can't be exported")
        val buffer = WipingBuffer()
        try {
            DataOutputStream(buffer).use { out ->
                out.writeUTF(key.privateKey.algorithm)
                out.writeInt(pkcs8.size)
                out.write(pkcs8)
                out.writeInt(key.certificates.size)
                for (cert in key.certificates) {
                    val der = cert.encoded
                    out.writeInt(der.size)
                    out.write(der)
                }
            }
            return buffer.toByteArray()
        } finally {
            pkcs8.fill(0)
            buffer.wipe()
        }
    }

    private fun decodePayload(plain: ByteArray): ApkSigningKey {
        val input = DataInputStream(ByteArrayInputStream(plain))
        val algorithm = input.readUTF()
        val pkcs8 = field(input)
        try {
            val factory = CertificateFactory.getInstance("X.509")
            val count = input.readInt()
            if (count !in 1..MAX_CERTIFICATES) throw IOException("bad certificate count")
            val chain = List(count) {
                factory.generateCertificate(ByteArrayInputStream(field(input))) as X509Certificate
            }
            if (input.read() != -1) throw IOException("trailing bytes")
            val spec = PKCS8EncodedKeySpec(pkcs8)
            val private = KeyFactory.getInstance(algorithm).generatePrivate(spec)
            return ApkSigningKey(private, chain)
        } finally {
            pkcs8.fill(0)
        }
    }

    private fun field(input: DataInputStream): ByteArray {
        val size = input.readInt()
        if (size !in 1..MAX_FIELD_BYTES) throw IOException("bad field size")
        return ByteArray(size).also { input.readFully(it) }
    }

    /** The private key signs, and the certificate's public key verifies that signature. */
    private fun matches(key: ApkSigningKey): Boolean = runCatching {
        val cert = key.certificates.first()
        val algorithm = when (key.privateKey.algorithm) {
            "RSA" -> "SHA256withRSA"
            "EC" -> "SHA256withECDSA"
            "DSA" -> "SHA256withDSA"
            else -> return false
        }
        val probe = "fushicho key backup check".toByteArray()
        val sig = Signature.getInstance(algorithm).run {
            initSign(key.privateKey)
            update(probe)
            sign()
        }
        Signature.getInstance(algorithm).run {
            initVerify(cert.publicKey)
            update(probe)
            verify(sig)
        }
    }.getOrDefault(false)

    /** A ByteArrayOutputStream whose internal buffer can be cleared (it holds the private key). */
    private class WipingBuffer : ByteArrayOutputStream(4096) {
        fun wipe() {
            buf.fill(0)
            reset()
        }
    }
}
