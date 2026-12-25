package dev.fushicho.loader.io

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.jar.JarFile

/** Checks a zip signed the way Java signs JARs (`jarsigner`), against one pinned certificate. */
object SignedZip {
    /** More than any core unpacks to; read before the signature is known to be good. */
    private const val MAX_UNPACKED = 64L * 1024 * 1024
    private val SIGNATURE_FILE = Regex("META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|DSA|EC))", RegexOption.IGNORE_CASE)

    /** SHA-256 of a certificate, as `apksigner` and `keytool` name it (lowercase hex, no colons). */
    fun fingerprint(certificate: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(certificate).joinToString("") { "%02x".format(it.toInt() and 0xFF) }

    /**
     * Returns when every file in [zip] is signed with the key of the certificate whose
     * [fingerprint] is [pinned], and [required] are among them; throws otherwise.
     */
    fun verify(zip: File, pinned: String, required: Set<String>) {
        if (pinned.isEmpty()) throw IOException("this build has no key to check the download with")
        val seen = HashSet<String>()
        try {
            JarFile(zip, true).use { jar ->
                val buf = ByteArray(64 * 1024)
                var total = 0L
                for (entry in jar.entries()) {
                    if (entry.isDirectory || SIGNATURE_FILE.matches(entry.name)) continue
                    // An entry's signers are known once all of it was read; a changed one throws here.
                    jar.getInputStream(entry).use { input ->
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            total += n
                            if (total > MAX_UNPACKED) throw IOException("the download is far too big")
                        }
                    }
                    val ours = entry.codeSigners.orEmpty().any { signer ->
                        signer.signerCertPath.certificates.firstOrNull()?.let { fingerprint(it.encoded) == pinned } == true
                    }
                    if (!ours) throw IOException("${entry.name} in the download is not signed with Fushicho's key")
                    seen += entry.name
                }
            }
        } catch (e: SecurityException) {
            throw IOException("the download is not what was signed (${e.message})", e)
        }
        val missing = required - seen
        if (missing.isNotEmpty()) throw IOException("the download has no ${missing.joinToString()}")
    }
}
