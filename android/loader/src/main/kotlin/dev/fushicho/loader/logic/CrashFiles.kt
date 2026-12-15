package dev.fushicho.loader.logic

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Saves an uncaught Java/Kotlin crash in Discord's process as a text file in Fushicho's `logs`
 * folder, so it can be read on the phone. Only the newest [KEEP] crash files are kept.
 * Native crashes (in C/C++ code) end the process without reaching this.
 */
object CrashFiles {
    const val PREFIX = "crash-"
    const val SUFFIX = ".txt"
    const val KEEP = 5

    fun fileName(timeMillis: Long): String =
        PREFIX + SimpleDateFormat("yyyyMMdd-HHmmss-SSS", Locale.US).format(Date(timeMillis)) + SUFFIX

    fun report(timeMillis: Long, thread: String, error: Throwable, header: List<String>): String = buildString {
        append("Fushicho crash report\n")
        append("Time: ").append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.US).format(Date(timeMillis))).append('\n')
        for (line in header) append(line).append('\n')
        append("Thread: ").append(thread).append("\n\n")
        append(stackTrace(error))
    }

    /** Writes the report and prunes old ones. Returns the file, or null if it couldn't be written. */
    fun save(dir: File, timeMillis: Long, thread: String, error: Throwable, header: List<String>): File? = try {
        if (!dir.isDirectory) dir.mkdirs()
        var file = File(dir, fileName(timeMillis))
        var n = 1
        while (file.exists()) file = File(dir, fileName(timeMillis).removeSuffix(SUFFIX) + "-" + n++ + SUFFIX)
        file.writeText(report(timeMillis, thread, error, header), Charsets.UTF_8)
        prune(dir, KEEP)
        file
    } catch (_: Throwable) {
        null
    }

    /** Deletes all but the newest [keep] crash files (names sort by time). */
    fun prune(dir: File, keep: Int) {
        val crashes = dir.listFiles { f -> f.isFile && f.name.startsWith(PREFIX) && f.name.endsWith(SUFFIX) }
            ?.sortedBy { it.name } ?: return
        crashes.dropLast(keep).forEach { it.delete() }
    }

    /**
     * A handler that saves the crash, then hands it to [previous] (Android's own handler, or
     * whatever Discord installed), so the app still crashes exactly as it would without Fushicho.
     */
    fun handler(
        dir: File,
        previous: Thread.UncaughtExceptionHandler?,
        header: () -> List<String>,
        clock: () -> Long = System::currentTimeMillis,
    ): Thread.UncaughtExceptionHandler = Thread.UncaughtExceptionHandler { thread, error ->
        try {
            val lines = try { header() } catch (_: Throwable) { emptyList() }
            val file = save(dir, clock(), thread.name, error, lines)
            Logger.e("Discord crashed on thread ${thread.name}" + (file?.let { "; saved ${it.name}" } ?: ""), error)
        } catch (_: Throwable) {
        }
        previous?.uncaughtException(thread, error)
    }
}
