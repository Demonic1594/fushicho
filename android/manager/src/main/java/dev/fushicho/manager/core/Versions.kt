// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * A small semantic-version reader: `1.2.3`, `v1.2`, `0.1.0-beta.2`, `1.0.0+build`. Missing parts
 * count as 0. A pre-release sorts before the matching release, like SemVer 2.0.
 */
data class Version(val parts: List<Int>, val preRelease: String?) : Comparable<Version> {

    override fun compareTo(other: Version): Int {
        val n = maxOf(parts.size, other.parts.size)
        for (i in 0 until n) {
            val c = parts.getOrElse(i) { 0 }.compareTo(other.parts.getOrElse(i) { 0 })
            if (c != 0) return c
        }
        return when {
            preRelease == other.preRelease -> 0
            preRelease == null -> 1
            other.preRelease == null -> -1
            else -> comparePreRelease(preRelease, other.preRelease)
        }
    }

    override fun toString(): String =
        parts.joinToString(".") + (preRelease?.let { "-$it" } ?: "")

    companion object {
        private val pattern = Regex("""^[vV]?(\d{1,9}(?:\.\d{1,9}){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$""")

        /** Returns null for anything that isn't a version (null, blank, "dev", "1..2"). */
        fun parse(text: String?): Version? {
            val m = pattern.matchEntire(text?.trim() ?: return null) ?: return null
            return Version(m.groupValues[1].split('.').map { it.toInt() }, m.groupValues[2].ifEmpty { null })
        }

        private fun comparePreRelease(a: String, b: String): Int {
            val x = a.split('.')
            val y = b.split('.')
            for (i in 0 until minOf(x.size, y.size)) {
                val xi = x[i].toIntOrNull()
                val yi = y[i].toIntOrNull()
                val c = when {
                    xi != null && yi != null -> xi.compareTo(yi)
                    xi != null -> -1
                    yi != null -> 1
                    else -> x[i].compareTo(y[i])
                }
                if (c != 0) return c
            }
            return x.size.compareTo(y.size)
        }
    }
}

/**
 * One build of the loader APK: its version, and what tells its file apart from other builds
 * ([ApkZip.entryId]; null when that isn't known).
 */
data class LoaderBuild(val version: String, val fileId: String? = null)

/** How the loader inside an installed, patched Discord compares with the one in this manager. */
enum class LoaderUpdate(
    /** The manager offers to put its own loader into Discord. */
    val offered: Boolean,
) {
    NOT_INSTALLED(false),
    UP_TO_DATE(false),
    UPDATE_AVAILABLE(true),

    /** The same version, but not the same file: this manager carries another build of it. */
    OTHER_BUILD(true),
    INSTALLED_IS_NEWER(false),
    UNKNOWN(false),
}

object Versions {
    fun loaderUpdate(installed: LoaderBuild?, bundled: LoaderBuild?): LoaderUpdate {
        if (installed == null) return LoaderUpdate.NOT_INSTALLED
        if (bundled == null) return LoaderUpdate.UNKNOWN
        val filesKnown = installed.fileId != null && bundled.fileId != null
        if (filesKnown && installed.fileId == bundled.fileId) return LoaderUpdate.UP_TO_DATE
        val i = Version.parse(installed.version) ?: return LoaderUpdate.UNKNOWN
        val b = Version.parse(bundled.version) ?: return LoaderUpdate.UNKNOWN
        val c = i.compareTo(b)
        return when {
            c < 0 -> LoaderUpdate.UPDATE_AVAILABLE
            c > 0 -> LoaderUpdate.INSTALLED_IS_NEWER
            filesKnown -> LoaderUpdate.OTHER_BUILD
            else -> LoaderUpdate.UP_TO_DATE
        }
    }
}
