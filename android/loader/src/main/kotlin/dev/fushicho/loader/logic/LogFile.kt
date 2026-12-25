package dev.fushicho.loader.logic

import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Keeps the loader's log in a file inside Fushicho's folder, so it can be read on the phone (for
 * example through the Files app when files access is on) without a computer. The file holds
 * several process starts, the newest last: Android also starts Discord in the background (for a
 * push message, say), and a few of those must not push out the start that went wrong. Once it is
 * longer than a quarter of [maxBytes], the next start moves it to [PREVIOUS] and begins a new one.
 * Debug lines are left out, and writing stops at [maxBytes] with one closing line. Never throws.
 */
class LogFile(
    private val dir: File,
    private val maxBytes: Long = DEFAULT_MAX_BYTES,
    private val clock: () -> Long = System::currentTimeMillis,
) : LogSink {
    companion object {
        const val NAME = "loader.log"
        const val PREVIOUS = "loader.previous.log"
        const val DEFAULT_MAX_BYTES = 512L * 1024
        const val FULL_LINE = "[log full: later lines only go to Android's log]\n"
    }

    val file = File(dir, NAME)
    private var written = 0L
    private var full = false
    private var ready = false
    private val time = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)
    private val date = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)

    /** Begins this process start's part of the log: [header], then when it started. */
    @Synchronized
    fun start(header: String) {
        ready = false
        try {
            if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) return
            if (file.length() > maxBytes / 4) {
                val previous = File(dir, PREVIOUS)
                previous.delete()
                if (!file.renameTo(previous)) file.delete()
            }
            written = file.length() // 0 when there is none
            full = false
            ready = true
            val gap = if (written > 0) "\n" else ""
            appendRaw(gap + header.trimEnd('\n') + "\nStarted: " + synchronized(time) { date.format(Date(clock())) } + "\n")
        } catch (_: Throwable) {
            ready = false
        }
    }

    override fun write(level: Logger.Level, message: String, error: Throwable?) {
        if (level == Logger.Level.DEBUG) return
        val line = StringBuilder()
        line.append(stamp()).append(' ').append(level.name.first()).append(' ').append(message).append('\n')
        if (error != null) line.append(stackTrace(error))
        synchronized(this) { appendRaw(line.toString()) }
    }

    private fun stamp(): String = synchronized(time) { time.format(Date(clock())) }

    private fun appendRaw(text: String) {
        if (!ready || full) return
        try {
            val bytes = text.toByteArray(Charsets.UTF_8)
            if (written + bytes.size > maxBytes) {
                full = true
                FileOutputStream(file, true).use { it.write(FULL_LINE.toByteArray(Charsets.UTF_8)) }
                return
            }
            FileOutputStream(file, true).use { it.write(bytes) }
            written += bytes.size
        } catch (_: Throwable) {
            // Best effort: the line still went to Android's log.
        }
    }
}

/** Sends every line to each sink in turn; one failing sink never stops the others. */
class TeeSink(private vararg val sinks: LogSink) : LogSink {
    override fun write(level: Logger.Level, message: String, error: Throwable?) {
        for (sink in sinks) {
            try {
                sink.write(level, message, error)
            } catch (_: Throwable) {
            }
        }
    }
}

internal fun stackTrace(error: Throwable): String = try {
    val out = StringWriter()
    PrintWriter(out).use { error.printStackTrace(it) }
    out.toString()
} catch (_: Throwable) {
    error.toString() + "\n"
}
