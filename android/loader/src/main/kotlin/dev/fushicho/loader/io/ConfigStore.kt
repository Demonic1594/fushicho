package dev.fushicho.loader.io

import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.Logger
import java.io.File

/**
 * Reads and writes `home/config.json`. A missing or empty file gives the defaults (and they are
 * written); a corrupted one is kept as `config.json.corrupt` (so nothing is silently lost) and
 * replaced by the defaults. A file that exists but cannot be read (an I/O error) gives the
 * defaults for this call only and is never overwritten, so a transient error loses nothing.
 *
 * @param readText how the file is read; replaceable in tests to simulate I/O errors.
 */
class ConfigStore(
    val file: File,
    private val readText: (File) -> String = { it.readText(Charsets.UTF_8) },
) {
    val corruptFile: File get() = File(file.parentFile, file.name + ".corrupt")

    @Synchronized
    fun load(): MutableMap<String, Any?> {
        val text = try {
            if (file.isFile) readText(file) else null
        } catch (t: Throwable) {
            Logger.w("Could not read ${file.name}; using the defaults without touching the file", t)
            return ConfigModel.defaults()
        }

        val parsed: Map<String, Any?>? = if (text.isNullOrBlank()) {
            null
        } else {
            try {
                JsonValues.parseObject(text)
            } catch (t: Throwable) {
                Logger.w("${file.name} is corrupted (${t.message}); keeping it as ${corruptFile.name} and using defaults")
                try {
                    AtomicFiles.writeText(corruptFile, text)
                } catch (e: Throwable) {
                    Logger.w("Could not back up the corrupted config", e)
                }
                null
            }
        }

        val result = ConfigModel.normalize(parsed)
        if (result.changed || parsed == null) {
            try {
                write(result.config)
            } catch (t: Throwable) {
                Logger.w("Could not write ${file.name}", t)
            }
        }
        return result.config
    }

    /** Normalizes and writes [config] atomically. Returns what was written. */
    @Synchronized
    fun save(config: Map<String, Any?>): MutableMap<String, Any?> {
        val normalized = ConfigModel.normalize(config).config
        write(normalized)
        return normalized
    }

    private fun write(config: Map<String, Any?>) {
        AtomicFiles.writeText(file, JsonValues.stringify(config, indent = 2) + "\n")
    }
}
