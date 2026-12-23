package dev.fushicho.loader.logic

/**
 * The precompiled core (docs/architecture.md section 1), pure logic.
 *
 * Hermes can only run bytecode of its own version, and Discord's own bundle is bytecode too: the
 * version in that bundle's header is the version this Discord's Hermes runs. The loader APK
 * carries the core compiled for some versions (`assets/fushicho.<version>.hbc`) next to the plain
 * `fushicho.js`, which every Hermes can run. (Idea from Unbound's loader; written for Fushicho.)
 *
 * A start with the bytecode is written down before it runs and crossed out by the core's first
 * call to the loader, which only a core that runs can make (`boot.ok` comes seconds later, after
 * someone may have closed Discord again). One that is never crossed out makes the next start use
 * the plain core; after [TRIES] of them in a row the bytecode is left alone until it changes. A
 * crash after that first call is the boot guard's: its safe mode runs the plain core.
 */
object FastCorePlan {
    /** Enough of the file for [versionOf]. */
    const val HEADER_BYTES = 12
    const val TRIES = 2

    /** What every Hermes bytecode file starts with (`0x1F1903C103BC1FC6`, little endian). */
    private val MAGIC = intArrayOf(0xC6, 0x1F, 0xBC, 0x03, 0xC1, 0x03, 0x19, 0x1F)

    /** The bytecode version of a file that starts with [header], or null when it isn't bytecode. */
    fun versionOf(header: ByteArray): Int? {
        if (header.size < HEADER_BYTES) return null
        for (i in MAGIC.indices) if (header[i].toInt() and 0xFF != MAGIC[i]) return null
        var version = 0
        for (i in 0 until 4) version = version or ((header[MAGIC.size + i].toInt() and 0xFF) shl (8 * i))
        return version.takeIf { it > 0 }
    }

    /** The APK entry of the core compiled for [version]. */
    fun asset(version: Int): String = "assets/fushicho.$version.hbc"

    /** What `home/fast-core` holds: which bytecode, how many tries in a row didn't finish, and whether one is running. */
    data class Record(val id: String, val failures: Int, val trying: Boolean)

    /** `<id> <failures> <0|1>`; anything else is null. */
    fun parse(text: String?): Record? {
        val parts = text?.trim()?.split(' ') ?: return null
        if (parts.size != 3 || parts[0].isEmpty()) return null
        val failures = parts[1].toIntOrNull()?.takeIf { it >= 0 } ?: return null
        val trying = when (parts[2]) { "0" -> false; "1" -> true; else -> return null }
        return Record(parts[0], failures, trying)
    }

    fun format(r: Record): String = "${r.id} ${r.failures} ${if (r.trying) 1 else 0}"

    /** What to do now, what to write down first, and why the plain core is used (null when it isn't). */
    data class Step(val use: Boolean, val record: Record, val why: String?)

    /** The next start with the bytecode [id], after [last] (what an earlier start wrote down). */
    fun next(last: Record?, id: String): Step {
        if (last == null || last.id != id) return Step(true, Record(id, 0, true), null)
        if (last.trying) {
            val failures = last.failures + 1
            return Step(false, Record(id, failures, false), if (failures >= TRIES) OFF else ONCE)
        }
        if (last.failures >= TRIES) return Step(false, last, OFF)
        return Step(true, last.copy(trying = true), null)
    }

    private const val ONCE = "the core didn't start from it last time; the plain core is used this time"
    private const val OFF = "the core didn't start from it twice; the plain core is used until Fushicho is updated or you turn this off and on"
}
