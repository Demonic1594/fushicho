package dev.fushicho.loader.logic

/** Where log lines go. The Android build installs a sink that writes to Xposed and logcat. */
fun interface LogSink {
    fun write(level: Logger.Level, message: String, error: Throwable?)
}

/**
 * Tiny logging facade so the pure logic can log without Android types.
 * Logging must never throw: a failing sink is ignored.
 */
object Logger {
    enum class Level { DEBUG, INFO, WARN, ERROR }

    @Volatile
    var sink: LogSink = LogSink { _, _, _ -> }

    fun d(message: String) = write(Level.DEBUG, message, null)
    fun i(message: String) = write(Level.INFO, message, null)
    fun w(message: String, error: Throwable? = null) = write(Level.WARN, message, error)
    fun e(message: String, error: Throwable? = null) = write(Level.ERROR, message, error)

    private fun write(level: Level, message: String, error: Throwable?) {
        try {
            sink.write(level, message, error)
        } catch (_: Throwable) {
            // Logging is best effort.
        }
    }
}
