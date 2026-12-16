// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.Calendar
import java.util.Date
import java.util.TimeZone

/**
 * The key patched Discord is signed with. It is generated on the phone the first time the manager
 * patches, so nobody else holds it: LSPatch's built-in key is public, and anyone could sign an
 * "update" for an app signed with it.
 *
 * Android has no public API that writes a self-signed certificate into a file keystore, so the
 * X.509 certificate is DER-encoded here by hand (a v1 certificate: no extensions are needed for
 * APK signing) and signed with the platform's SHA256withRSA.
 */
class SigningKey(val keystore: File, val password: String, val alias: String) {

    /** The signing certificate, for comparing with what Android reports for an installed app. */
    fun certificate(): X509Certificate {
        val ks = load()
        return ks.getCertificate(alias) as? X509Certificate
            ?: throw IOException("Keystore has no certificate named '$alias'")
    }

    /** Lower-case hex SHA-256 of the certificate's DER bytes (= PackageManager's Signature bytes). */
    fun certificateSha256(): String = Checksums.sha256(certificate().encoded)

    /** The key and certificate chain, for signing APKs again after the manifest is changed ([ApkRewriter]). */
    fun apkSigner(): ApkSigningKey {
        val entry = load().getEntry(alias, KeyStore.PasswordProtection(password.toCharArray())) as? KeyStore.PrivateKeyEntry
            ?: throw IOException("Keystore has no private key named '$alias'")
        return ApkSigningKey(entry.privateKey, entry.certificateChain.map { it as X509Certificate })
    }

    private fun load(): KeyStore = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
        keystore.inputStream().use { load(it, password.toCharArray()) }
    }

    companion object {
        private const val PASSWORD_SUFFIX = ".password"

        /** The key in [keystore], or null when the manager has none yet (it never creates one here). */
        fun loadExisting(keystore: File, alias: String = Fushicho.KEY_ALIAS): SigningKey? {
            if (!keystore.exists()) return null
            return loadOrCreate(keystore, alias)
        }

        /**
         * Puts [key] (from a backup, [KeyBackup]) in place of the manager's key, or installs it when
         * there is none yet. The keystore file is rewritten in the phone's own keystore type and
         * moved over the old one in one rename, keeping the existing keystore password, so an
         * interrupted restore leaves either the old key or the new one, never a mix.
         */
        fun replace(keystore: File, key: ApkSigningKey, alias: String = Fushicho.KEY_ALIAS, random: SecureRandom = SecureRandom()): SigningKey {
            require(key.certificates.isNotEmpty()) { "no certificate" }
            val passwordFile = File(keystore.path + PASSWORD_SUFFIX)
            if (keystore.exists() && !passwordFile.isFile) {
                throw IOException(
                    "The signing key ${keystore.name} exists but its password file ${passwordFile.name} is missing. " +
                        "Refusing to replace it."
                )
            }
            keystore.parentFile?.mkdirs()
            val password = if (passwordFile.isFile) passwordFile.readText().trim()
            else ByteArray(18).also(random::nextBytes).let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
            ks.setKeyEntry(alias, key.privateKey, password.toCharArray(), key.certificates.toTypedArray())
            val tmp = File(keystore.path + ".tmp")
            try {
                FileOutputStream(tmp).use { out ->
                    ks.store(out, password.toCharArray())
                    out.flush()
                    out.fd.sync()
                }
                // Read the staged copy back before it replaces anything: a keystore that can't be
                // opened, or holds another certificate, must never take the old key's place.
                val staged = SigningKey(tmp, password, alias)
                val readBack = runCatching {
                    staged.apkSigner() // the private key opens with the password
                    staged.certificate().encoded.contentEquals(key.certificates.first().encoded)
                }
                if (!readBack.getOrDefault(false)) {
                    throw IOException("The restored signing key could not be read back; the current key is unchanged")
                }
                if (!passwordFile.isFile) {
                    val tmpPassword = File(passwordFile.path + ".tmp")
                    FileOutputStream(tmpPassword).use { out ->
                        out.write(password.toByteArray(Charsets.UTF_8))
                        out.flush()
                        out.fd.sync()
                    }
                    if (!tmpPassword.renameTo(passwordFile)) {
                        tmpPassword.delete()
                        throw IOException("Could not save the signing key")
                    }
                }
                if (!tmp.renameTo(keystore)) throw IOException("Could not save the signing key")
            } finally {
                if (tmp.exists()) tmp.delete()
            }
            return SigningKey(keystore, password, alias)
        }

        /**
         * Loads the key from [keystore], or creates both files if the keystore doesn't exist. The
         * password sits next to the keystore in app-private storage: it only satisfies the keystore
         * format, the protection is the private directory.
         */
        fun loadOrCreate(
            keystore: File,
            alias: String = Fushicho.KEY_ALIAS,
            now: Date = Date(),
            random: SecureRandom = SecureRandom(),
        ): SigningKey {
            val passwordFile = File(keystore.path + PASSWORD_SUFFIX)
            if (keystore.isFile && passwordFile.isFile) {
                val key = SigningKey(keystore, passwordFile.readText().trim(), alias)
                key.certificate() // fails loudly if the files are damaged
                return key
            }
            // Never generate a new key over an existing keystore: patched Discord installs signed
            // with it could no longer be updated in place (same refusal as scripts/patch-discord.sh).
            if (keystore.exists()) {
                throw IOException(
                    "The signing key ${keystore.name} exists but its password file ${passwordFile.name} is missing. " +
                        "Refusing to replace the key. To start over with a new key, clear the manager's storage in " +
                        "Android's app settings (the patched Discord then has to be uninstalled before it can be updated)."
                )
            }
            keystore.parentFile?.mkdirs()
            val password = ByteArray(18).also(random::nextBytes).let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
            val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, random) }.generateKeyPair()
            val cert = SelfSignedCertificate.create(pair, "CN=Fushicho Patch Key,O=Fushicho", now, random)

            // KeyStore.getDefaultType(): "BKS" on Android, "pkcs12" on desktop Java. LSPatch opens
            // the keystore with the same call, so both sides always agree on the format.
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
            ks.setKeyEntry(alias, pair.private, password.toCharArray(), arrayOf(cert))
            val tmp = File(keystore.path + ".tmp")
            tmp.outputStream().use { ks.store(it, password.toCharArray()) }
            val tmpPassword = File(passwordFile.path + ".tmp").apply { writeText(password) }
            if (!tmpPassword.renameTo(passwordFile) || !tmp.renameTo(keystore)) {
                throw IOException("Could not save the signing key")
            }
            return SigningKey(keystore, password, alias)
        }
    }
}

/** Minimal DER writer for one self-signed X.509 v1 certificate with an RSA key. */
object SelfSignedCertificate {
    private val SHA256_WITH_RSA = intArrayOf(1, 2, 840, 113549, 1, 1, 11)
    private val ATTRIBUTE_OIDS = mapOf(
        "CN" to intArrayOf(2, 5, 4, 3),
        "O" to intArrayOf(2, 5, 4, 10),
        "OU" to intArrayOf(2, 5, 4, 11),
        "C" to intArrayOf(2, 5, 4, 6),
    )
    private const val VALIDITY_YEARS = 30

    fun create(pair: KeyPair, distinguishedName: String, now: Date, random: SecureRandom): X509Certificate {
        val name = encodeName(distinguishedName)
        val algorithm = seq(oid(SHA256_WITH_RSA), byteArrayOf(0x05, 0x00))
        // Backdated a day so a phone with a slightly wrong clock still accepts it.
        val notBefore = Date(now.time - 24L * 60 * 60 * 1000)
        val notAfter = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
            time = now
            add(Calendar.YEAR, VALIDITY_YEARS)
        }.time
        val serial = BigInteger(63, random).add(BigInteger.ONE) // positive, never zero
        val tbs = seq(
            integer(serial),
            algorithm,
            name,
            seq(time(notBefore), time(notAfter)),
            name,
            pair.public.encoded, // already a DER SubjectPublicKeyInfo
        )
        val signature = Signature.getInstance("SHA256withRSA").run {
            initSign(pair.private)
            update(tbs)
            sign()
        }
        val der = seq(tbs, algorithm, bitString(signature))
        return CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()) as X509Certificate
    }

    /** "CN=a,O=b" -> Name; values must not contain ',' or '='. */
    internal fun encodeName(dn: String): ByteArray {
        val rdns = dn.split(',').map { it.trim() }.filter { it.isNotEmpty() }.map { part ->
            val key = part.substringBefore('=').trim().uppercase()
            val value = part.substringAfter('=', "").trim()
            val attrOid = ATTRIBUTE_OIDS[key] ?: throw IllegalArgumentException("Unsupported attribute $key")
            require(value.isNotEmpty()) { "Empty value for $key" }
            val encodedValue = if (key == "C") tlv(0x13, value.toByteArray(Charsets.US_ASCII)) // PrintableString
            else tlv(0x0c, value.toByteArray(Charsets.UTF_8)) // UTF8String
            tlv(0x31, seq(oid(attrOid), encodedValue)) // SET OF one AttributeTypeAndValue
        }
        require(rdns.isNotEmpty()) { "Empty distinguished name" }
        return seq(*rdns.toTypedArray())
    }

    /** RFC 5280: UTCTime for years 1950-2049, GeneralizedTime otherwise. */
    internal fun time(date: Date): ByteArray {
        val c = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { time = date }
        val year = c.get(Calendar.YEAR)
        fun two(v: Int) = (if (v < 10) "0" else "") + v
        val rest = two(c.get(Calendar.MONTH) + 1) + two(c.get(Calendar.DAY_OF_MONTH)) +
            two(c.get(Calendar.HOUR_OF_DAY)) + two(c.get(Calendar.MINUTE)) + two(c.get(Calendar.SECOND)) + "Z"
        return if (year in 1950..2049) tlv(0x17, (two(year % 100) + rest).toByteArray(Charsets.US_ASCII))
        else tlv(0x18, (year.toString().padStart(4, '0') + rest).toByteArray(Charsets.US_ASCII))
    }

    internal fun oid(arcs: IntArray): ByteArray {
        require(arcs.size >= 2)
        val body = ByteArrayOutputStream()
        writeBase128(body, arcs[0] * 40L + arcs[1])
        for (i in 2 until arcs.size) writeBase128(body, arcs[i].toLong())
        return tlv(0x06, body.toByteArray())
    }

    private fun writeBase128(out: ByteArrayOutputStream, value: Long) {
        val groups = ArrayList<Int>()
        var v = value
        do {
            groups.add((v and 0x7f).toInt())
            v = v ushr 7
        } while (v != 0L)
        for (i in groups.indices.reversed()) out.write(if (i != 0) groups[i] or 0x80 else groups[i])
    }

    private fun integer(value: BigInteger) = tlv(0x02, value.toByteArray())
    private fun bitString(bytes: ByteArray) = tlv(0x03, byteArrayOf(0) + bytes)
    private fun seq(vararg parts: ByteArray) = tlv(0x30, parts.fold(ByteArray(0)) { acc, b -> acc + b })

    internal fun tlv(tag: Int, body: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(tag)
        val len = body.size
        when {
            len < 0x80 -> out.write(len)
            len <= 0xff -> { out.write(0x81); out.write(len) }
            len <= 0xffff -> { out.write(0x82); out.write(len ushr 8); out.write(len and 0xff) }
            else -> { out.write(0x83); out.write(len ushr 16); out.write((len ushr 8) and 0xff); out.write(len and 0xff) }
        }
        out.write(body)
        return out.toByteArray()
    }
}
