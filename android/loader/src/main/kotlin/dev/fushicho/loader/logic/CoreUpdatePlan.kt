package dev.fushicho.loader.logic

/**
 * Cores that arrive after the app was installed (docs/architecture.md section 9), pure logic.
 *
 * The app carries a core of its own, and most fixes only change the core. So the loader fetches a
 * newer one, checks its signature and runs it from the next start on. Which one is newer is told by
 * the build number: the time of the commit it was made from, in seconds.
 *
 * A start with a downloaded core is written down before it runs, crossed out by the core's first
 * call to the loader ([Phase.HEARD]) and marked good by `boot.ok`. A start that never got to the
 * first call, or crashed before `boot.ok`, makes the next start run the app's own core; after
 * [TRIES] of them the download is dropped and that build isn't fetched again.
 */
object CoreUpdatePlan {
    const val TRIES = 2
    const val CHECK_EVERY_MS = 6 * 60 * 60 * 1000L

    private const val FORMAT = 1
    private val VERSION = Regex("[0-9A-Za-z.+-]{1,60}")

    /**
     * What `core.json` says about a core.
     * @param needsLoader the oldest loader it runs on ([dev.fushicho.loader.LoaderInfo.CONTRACT]).
     * @param appBuild the last build that changed the app itself, which only a new manager brings.
     */
    data class Info(val build: Long, val version: String, val needsLoader: Int, val appBuild: Long)

    fun parseInfo(text: String): Info? {
        val map = try {
            JsonValues.parseObject(text)
        } catch (_: JsonValues.InvalidValueException) {
            return null
        }
        if (map["format"] != FORMAT) return null
        val build = (map["build"] as? Number)?.toLong()?.takeIf { it > 0 } ?: return null
        val version = (map["version"] as? String)?.takeIf(VERSION::matches) ?: return null
        val needsLoader = map["needsLoader"] as? Int ?: return null
        val appBuild = (map["appBuild"] as? Number)?.toLong() ?: return null
        return Info(build, version, needsLoader, appBuild)
    }

    enum class Phase { IDLE, TRYING, HEARD, GOOD }

    /** What `home/update/state` holds: the downloaded build, how many of its starts failed, and how far the last one got. */
    data class Record(val build: Long, val failures: Int, val phase: Phase)

    /** `<build> <failures> <phase>`; anything else is null. */
    fun parse(text: String?): Record? {
        val parts = text?.trim()?.split(' ') ?: return null
        if (parts.size != 3) return null
        val build = parts[0].toLongOrNull() ?: return null
        val failures = parts[1].toIntOrNull()?.takeIf { it >= 0 } ?: return null
        val phase = Phase.entries.firstOrNull { it.name.lowercase() == parts[2] } ?: return null
        return Record(build, failures, phase)
    }

    fun format(r: Record): String = "${r.build} ${r.failures} ${r.phase.name.lowercase()}"

    /** @param why the reason the app's own core runs instead; null when the download is used. */
    data class Step(val use: Boolean, val record: Record, val why: String? = null, val drop: Boolean = false)

    /** @param lastStartCrashed whether the start before this one ended in a crash before `boot.ok` (the boot guard's count). */
    fun next(last: Record?, build: Long, lastStartCrashed: Boolean): Step {
        if (last == null || last.build != build) return Step(true, Record(build, 0, Phase.TRYING))
        if (last.phase == Phase.TRYING || last.phase == Phase.HEARD && lastStartCrashed) {
            val failures = last.failures + 1
            val drop = failures >= TRIES
            return Step(false, Record(build, failures, Phase.IDLE), if (drop) DROPPED else ONCE, drop)
        }
        return Step(true, if (last.phase == Phase.GOOD) last else last.copy(phase = Phase.TRYING))
    }

    private const val ONCE = "Discord didn't start with the downloaded core last time; the built-in one is used this time"
    private const val DROPPED = "Discord didn't start with the downloaded core twice, so it was removed; the built-in one is used"
}
