package dev.fushicho.loader.io

import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.Logger
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Reads and writes `home/config.json`. A missing or empty file gives the defaults (and they are
 * written); a corrupted one is kept as `config.json.corrupt` (so nothing is silently lost) and
 * replaced by the defaults. A file that exists but cannot be read (an I/O error) gives the
 * defaults for this call only and is never overwritten, so a transient error loses nothing:
 * [unreadable] is then true, and [save] refuses until a later [load] reads the file again
 * (whoever saves would otherwise write back the defaults it was given). The loader starts that
 * boot in safe mode with the reason "config-unreadable" (docs/architecture.md section 5).
 *
 * @param readText how the file is read; replaceable in tests to simulate I/O errors.
 */
class ConfigStore(
    val file: File,
    private val readText: (File) -> String = { it.readText(Charsets.UTF_8) },
) {
    /** Thrown by [save] while the stored file could not be read. */
    class UnreadableException(message: String) : IOException(message)

    val corruptFile: File get() = File(file.parentFile, file.name + ".corrupt")

    /**
     * True when the last [load] found the file but could not read it. The defaults it returned
     * stand in for a config that still exists, so nothing may write over the file until a
     * later [load] succeeds.
     */
    @Volatile
    var unreadable: Boolean = false
        private set

    /**
     * Changes made here while a core runs, which that core doesn't know about: it keeps its own
     * copy of the config and writes all of it back when anything changes.
     */
    private val held = ArrayList<(Map<String, Any?>) -> Map<String, Any?>>()

    @Synchronized
    fun load(): MutableMap<String, Any?> {
        val text = try {
            if (file.isFile) readText(file) else null
        } catch (t: Throwable) {
            Logger.w("Could not read ${file.name}; using the defaults without touching the file", t)
            unreadable = true
            return ConfigModel.defaults()
        }
        unreadable = false

        val parsed: Map<String, Any?>? = if (text.isNullOrBlank()) {
            null
        } else {
            try {
                JsonValues.parseObject(text)
            } catch (t: Throwable) {
                Logger.w("${file.name} is corrupted (${t.message}); keeping it as ${corruptFile.name} and using defaults")
                try {
                    // Moved, not written again: byte for byte the same, and it works on a full disk.
                    Files.move(file.toPath(), corruptFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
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

    /**
     * Normalizes and writes [config] atomically. Returns what was written.
     * @throws UnreadableException while [unreadable]: the file is kept as it is.
     */
    @Synchronized
    fun save(config: Map<String, Any?>): MutableMap<String, Any?> = store(held.fold(config) { c, change -> change(c) })

    /**
     * Applies [change] to the stored config in one step, for a change that a reload of Discord
     * follows. Until then ([loadForNewCore]) it is applied again to whatever the running core
     * saves, so that core can't undo it. Without a reload, call [release].
     */
    @Synchronized
    fun change(change: (Map<String, Any?>) -> Map<String, Any?>) {
        store(change(load()))
        held += change
    }

    /** The changes made with [change] are no longer applied to what the core saves. */
    @Synchronized
    fun release() = held.clear()

    /** The stored config for a core that starts now: it knows every change made so far. */
    @Synchronized
    fun loadForNewCore(): MutableMap<String, Any?> {
        release()
        return load()
    }

    private fun store(config: Map<String, Any?>): MutableMap<String, Any?> {
        if (unreadable) throw UnreadableException(UNREADABLE_MESSAGE)
        val normalized = ConfigModel.normalize(config).config
        write(normalized)
        return normalized
    }

    private fun write(config: Map<String, Any?>) {
        AtomicFiles.writeText(file, JsonValues.stringify(config, indent = 2) + "\n")
    }

    companion object {
        const val UNREADABLE_MESSAGE =
            "config.json could not be read when Discord started; it is not overwritten in this session (restart Discord to try again)"
    }
}
