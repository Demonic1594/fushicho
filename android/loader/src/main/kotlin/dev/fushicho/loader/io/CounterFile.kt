package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.SafeModePolicy
import java.io.File

/** A small counter kept in a file (missing or unreadable counts as 0). Never throws. */
class CounterFile(val file: File) {
    @Synchronized
    fun read(): Int = try {
        SafeModePolicy.parseCount(if (file.isFile) file.readText(Charsets.UTF_8) else null)
    } catch (t: Throwable) {
        Logger.w("Could not read ${file.name}", t)
        0
    }

    @Synchronized
    fun write(count: Int) {
        try {
            AtomicFiles.writeText(file, count.toString(), sync = false)
        } catch (t: Throwable) {
            Logger.w("Could not write ${file.name}", t)
        }
    }
}
