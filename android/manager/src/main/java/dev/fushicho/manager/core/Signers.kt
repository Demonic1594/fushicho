// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.ApkVerifier
import java.io.File

/**
 * Discord's real signing certificates (SHA-256, lower-case hex), as this phone has seen them. The
 * manager learns them from an official Discord installed from the Play Store, or from the original
 * APK recovered from inside a Discord it patched itself from such a source, and then checks APK
 * files the user picks against them. A Discord installed any other way never teaches a signer:
 * Discord re-signed by another mod's manager, or a fake one, would otherwise be taken for Discord.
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
     * Whether an installed, unpatched Discord can teach us its signer: only when the Play Store
     * installed it. No trust on first use: "unpatched" only means "not patched by LSPatch", so a
     * Discord re-signed by another mod's manager (or a fake com.discord) would be learned, kept
     * among the known signers for good and then used to reject genuine APK files.
     */
    fun mayLearnFromInstalled(state: DiscordState, fromPlayStore: Boolean): Boolean =
        state == DiscordState.OFFICIAL && fromPlayStore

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
     * and the config splits carry native code). A split signed by someone else is a problem. Splits
     * whose signature can't be verified are listed by [unreadable]; see [unverifiedSplitsProblem].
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

    /**
     * Picked files whose base APK is confirmed as Discord's must not carry a split with a missing or
     * broken signature: LSPatch re-signs every file, so a modified split (native code) would
     * otherwise ride along with a genuine base. Null when there is nothing to object to.
     */
    fun unverifiedSplitsProblem(unreadable: List<String>): String? =
        if (unreadable.isEmpty()) null
        else "The signature of these split APKs is missing or doesn't match their content: ${unreadable.joinToString()}. " +
            "They may be modified. Use the complete, unmodified split APKs that came with this Discord version."

    /** The warning logged when no signer is known yet. */
    fun unconfirmedWarning(fingerprint: String?): String =
        "WARNING: the manager hasn't seen an official Discord on this phone yet, so it can't confirm who " +
            "signed these files. Their certificate SHA-256 is " +
            (fingerprint?.let(KnownSigners::pretty) ?: "unreadable") +
            ". Only continue with files from a source you trust."
}

/**
 * Reads APK signatures with apksig (the library LSPatch signs with). Unlike Android's
 * `getPackageArchiveInfo`, which only parses base APKs ("Expected base APK, but found split"), this
 * also reads split APKs.
 */
object ApkSignatures {
    /**
     * The signers of the base APK [apk]: what Android reported ([fromAndroid]), or, when it reported
     * none, what apksig verifies. Android 9 and 10 never report any for an APK file: their
     * `getPackageArchiveInfo` reads the signature only for the old GET_SIGNATURES flag, so every
     * file looked unsigned there.
     */
    fun baseSigners(fromAndroid: Set<String>, apk: File, platformSdk: Int): Set<String> =
        fromAndroid.ifEmpty { verifiedSigners(apk, platformSdk) }

    /**
     * Lower-case SHA-256 of the certificates that validly sign [apk] on Android [platformSdk] and
     * later (v1/v2/v3/v3.1; source stamps don't count), plus the earlier certificates of its key
     * rotation lineage, like Android's signing certificate history. Empty when the APK is unsigned,
     * its signature is broken, or its content doesn't match the signature.
     */
    fun verifiedSigners(apk: File, platformSdk: Int): Set<String> = try {
        val result = ApkVerifier.Builder(apk).setMinCheckedPlatformVersion(platformSdk).build().verify()
        if (!result.isVerified) emptySet()
        else {
            val certs = result.signerCertificates + result.signingCertificateLineage?.certificatesInLineage.orEmpty()
            certs.map { Checksums.sha256(it.encoded) }.toCollection(LinkedHashSet())
        }
    } catch (e: Exception) {
        emptySet()
    }
}
