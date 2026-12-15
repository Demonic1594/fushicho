// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * Discord's real signing certificates (SHA-256, lower-case hex), as this phone has seen them. The
 * manager learns them from an official Discord installed from the Play Store, or from the original
 * APK recovered from inside a Discord it patched itself from such a source, and then checks APK
 * files the user picks against them.
 *
 * Stored per package as one line of comma-separated fingerprints ([encode] / [decode]).
 */
object KnownSigners {
    /** Discord could rotate its key; a few certificates (current and past) are kept per package. */
    const val MAX_PER_PACKAGE = 4

    private val hex64 = Regex("^[0-9a-f]{64}$")

    fun normalize(fingerprint: String): String? =
        fingerprint.trim().lowercase().replace(":", "").takeIf(hex64::matches)

    fun decode(stored: String?): Set<String> =
        stored.orEmpty().split(',').mapNotNull(::normalize).toCollection(LinkedHashSet())

    fun encode(signers: Set<String>): String = signers.mapNotNull(::normalize).distinct().joinToString(",")

    /** [known] plus [learned], newest last, capped at [MAX_PER_PACKAGE] (the oldest drop out). */
    fun merge(known: Set<String>, learned: Set<String>): Set<String> {
        val all = LinkedHashSet<String>()
        known.mapNotNullTo(all, ::normalize)
        for (s in learned.mapNotNull(::normalize)) {
            all.remove(s)
            all.add(s)
        }
        return all.toList().takeLast(MAX_PER_PACKAGE).toCollection(LinkedHashSet())
    }

    /**
     * Whether the original APK recovered from inside the installed patched Discord tells us
     * Discord's signer: only when the manager patched it itself (its own key) and that patch came
     * from a source whose signer was confirmed (the Play Store app, or files that matched).
     */
    fun mayLearnFromRecovered(state: DiscordState, lastPatchConfirmed: Boolean): Boolean =
        state == DiscordState.FUSHICHO_OURS && lastPatchConfirmed

    /**
     * Whether an installed, unpatched Discord can teach us its signer: when the Play Store installed
     * it, or (trust on first use) when nothing is known yet. A sideloaded "official" app with another
     * certificate never replaces what the Play Store taught us.
     */
    fun mayLearnFromInstalled(state: DiscordState, fromPlayStore: Boolean, knownEmpty: Boolean): Boolean =
        state == DiscordState.OFFICIAL && (fromPlayStore || knownEmpty)

    /** The Play Store's package name, as reported as the installer of an app. */
    const val PLAY_STORE = "com.android.vending"

    /** AB:CD:… (upper case, colon separated), the way Android and keytool print fingerprints. */
    fun pretty(fingerprint: String): String =
        (normalize(fingerprint) ?: fingerprint).uppercase().chunked(2).joinToString(":")
}

sealed class SignerVerdict {
    /** The files are signed with a certificate Discord is known to use on this phone. */
    data class Match(val fingerprint: String) : SignerVerdict()

    /** No signer is known yet: carry on, but say the files couldn't be confirmed. */
    data class Unconfirmed(val fingerprint: String?) : SignerVerdict()

    /** Stop: the files are signed by someone else, or their signature can't be read. */
    data class Reject(val message: String) : SignerVerdict()

    val confirmed: Boolean get() = this is Match
}

object SignerChecks {
    /**
     * @param known Discord's signers learned on this phone for this package (may be empty).
     * @param actual the signers Android reports for the picked base APK (empty: unreadable).
     */
    fun check(known: Set<String>, actual: Set<String>): SignerVerdict {
        val knownN = known.mapNotNull(KnownSigners::normalize).toSet()
        val actualN = actual.mapNotNull(KnownSigners::normalize).toSet()
        if (knownN.isEmpty()) return SignerVerdict.Unconfirmed(actualN.firstOrNull())
        if (actualN.isEmpty()) return SignerVerdict.Reject(
            "Android couldn't read the signature of the selected base APK, so the manager can't tell that " +
                "these files come from Discord. Use complete, unmodified Discord APK files."
        )
        val hit = actualN.firstOrNull { it in knownN }
        if (hit != null) return SignerVerdict.Match(hit)
        return SignerVerdict.Reject(
            "The selected files are not signed by Discord. Their certificate is\n" +
                KnownSigners.pretty(actualN.first()) + "\nbut Discord on this phone was signed with\n" +
                KnownSigners.pretty(knownN.last()) + "\nThey may be modified. Download Discord's APK files " +
                "from a trustworthy source, or install Discord from the Play Store and use \"Install Fushicho\"."
        )
    }

    /**
     * Split APKs must come from the same signer as the base (Android requires that for an install,
     * and the config splits carry native code). Splits whose signer can't be read are only listed
     * (null result plus names in [unreadable]); a split signed by someone else is a problem.
     */
    fun splitProblem(base: Set<String>, splits: Map<String, Set<String>>): String? {
        val baseN = base.mapNotNull(KnownSigners::normalize).toSet()
        if (baseN.isEmpty()) return null
        val foreign = splits.filter { (_, s) ->
            val n = s.mapNotNull(KnownSigners::normalize).toSet()
            n.isNotEmpty() && n.none { it in baseN }
        }.keys.sorted()
        if (foreign.isEmpty()) return null
        return "These split APKs are signed by someone else than the base APK: ${foreign.joinToString()}. " +
            "Use the split APKs that came with this Discord version."
    }

    fun unreadable(splits: Map<String, Set<String>>): List<String> = splits.filterValues { it.isEmpty() }.keys.sorted()

    /** The warning logged when no signer is known yet. */
    fun unconfirmedWarning(fingerprint: String?): String =
        "WARNING: the manager hasn't seen an official Discord on this phone yet, so it can't confirm who " +
            "signed these files. Their certificate SHA-256 is " +
            (fingerprint?.let(KnownSigners::pretty) ?: "unreadable") +
            ". Only continue with files from a source you trust."
}
