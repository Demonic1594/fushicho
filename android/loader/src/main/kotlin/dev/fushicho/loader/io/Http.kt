package dev.fushicho.loader.io

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI

/** A plain file download. Nothing about the phone, Discord or its user is sent. */
object Http {
    private const val REDIRECTS = 5
    private const val CONNECT_MS = 15_000
    private const val READ_MS = 30_000

    /** Writes what [url] serves into [into], which is gone again when this throws. At most [limit] bytes; https only. */
    fun download(url: String, limit: Long, into: File, plainAllowed: Boolean = false) {
        try {
            var next = URI(url)
            repeat(REDIRECTS + 1) {
                // Redirects are followed here, so that each address is checked.
                if (next.scheme != "https" && !(plainAllowed && next.scheme == "http")) throw IOException("${next.host} is not https")
                val c = next.toURL().openConnection() as HttpURLConnection
                try {
                    c.instanceFollowRedirects = false
                    c.connectTimeout = CONNECT_MS
                    c.readTimeout = READ_MS
                    c.useCaches = false
                    c.setRequestProperty("User-Agent", "Fushicho") // the system's own names the phone
                    val status = c.responseCode
                    if (status in 301..308 && status != 304) {
                        next = next.resolve(c.getHeaderField("Location") ?: throw IOException("${next.host} moved the file nowhere"))
                        return@repeat
                    }
                    if (status != 200) throw IOException("${next.host} answered $status")
                    save(c, limit, into)
                    return
                } finally {
                    c.disconnect()
                }
            }
            throw IOException("${next.host} redirects too often")
        } catch (t: Throwable) {
            into.delete()
            throw t
        }
    }

    private fun save(c: HttpURLConnection, limit: Long, into: File) {
        var total = 0L
        c.inputStream.use { input ->
            into.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > limit) throw IOException("the file is bigger than $limit bytes")
                    out.write(buf, 0, n)
                }
                out.fd.sync()
            }
        }
        val promised = c.getHeaderField("Content-Length")?.toLongOrNull()
        if (promised != null && promised != total) throw IOException("the download stopped at $total of $promised bytes")
    }
}
