// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SignersTest {
    private val discord = "ab".repeat(32)
    private val other = "cd".repeat(32)

    @Test fun encodeDecodeAndNormalize() {
        assertEquals(setOf(discord), KnownSigners.decode(" ${discord.uppercase()} ,junit,"))
        assertEquals(setOf(discord), KnownSigners.decode(KnownSigners.pretty(discord)))
        assertTrue(KnownSigners.decode(null).isEmpty())
        assertEquals("$discord,$other", KnownSigners.encode(linkedSetOf(discord, other, discord.uppercase())))
    }

    @Test fun mergeKeepsNewestFew() {
        val many = (0 until 6).map { "%064x".format(it) }
        var known = emptySet<String>()
        for (s in many) known = KnownSigners.merge(known, setOf(s))
        assertEquals(many.takeLast(KnownSigners.MAX_PER_PACKAGE), known.toList())
        // Seeing an old one again makes it newest.
        known = KnownSigners.merge(known, setOf(many[2]))
        assertEquals(many[2], known.last())
        assertEquals(KnownSigners.MAX_PER_PACKAGE, known.size)
    }

    @Test fun prettyFingerprint() {
        assertEquals("AB:AB", KnownSigners.pretty("abab").take(5))
        assertEquals(95, KnownSigners.pretty(discord).length)
    }

    @Test fun verdicts() {
        assertEquals(SignerVerdict.Match(discord), SignerChecks.check(setOf(discord, other), setOf(discord.uppercase())))
        assertTrue(SignerChecks.check(setOf(discord), setOf(discord)).confirmed)
        val unconfirmed = SignerChecks.check(emptySet(), setOf(other))
        assertEquals(SignerVerdict.Unconfirmed(other), unconfirmed)
        assertFalse(unconfirmed.confirmed)
        assertEquals(SignerVerdict.Unconfirmed(null), SignerChecks.check(emptySet(), emptySet()))
        val mismatch = SignerChecks.check(setOf(discord), setOf(other)) as SignerVerdict.Reject
        assertTrue(mismatch.message, "not signed by Discord" in mismatch.message && KnownSigners.pretty(other) in mismatch.message)
        val unreadable = SignerChecks.check(setOf(discord), emptySet()) as SignerVerdict.Reject
        assertTrue("couldn't read the signature" in unreadable.message)
        assertTrue(KnownSigners.pretty(other) in SignerChecks.unconfirmedWarning(other))
        assertTrue("unreadable" in SignerChecks.unconfirmedWarning(null))
    }

    @Test fun whenToLearn() {
        assertTrue(KnownSigners.mayLearnFromInstalled(DiscordState.OFFICIAL, fromPlayStore = true))
        // No trust on first use: an unpatched Discord from elsewhere may be another mod's re-signed
        // Discord or a fake, and would then reject genuine APK files for good.
        assertFalse(KnownSigners.mayLearnFromInstalled(DiscordState.OFFICIAL, fromPlayStore = false))
        for (s in DiscordState.entries - DiscordState.OFFICIAL) assertFalse(KnownSigners.mayLearnFromInstalled(s, true))
        assertTrue(KnownSigners.mayLearnFromRecovered(DiscordState.FUSHICHO_OURS, lastPatchConfirmed = true))
        assertFalse(KnownSigners.mayLearnFromRecovered(DiscordState.FUSHICHO_OURS, lastPatchConfirmed = false))
        assertFalse(KnownSigners.mayLearnFromRecovered(DiscordState.FUSHICHO_OTHER_KEY, lastPatchConfirmed = true))
    }

    @Test fun splitsMustShareTheBaseSigner() {
        val ok = mapOf("split_config.arm64_v8a.apk" to setOf(discord), "split_config.en.apk" to emptySet())
        assertEquals(null, SignerChecks.splitProblem(setOf(discord), ok))
        assertEquals(listOf("split_config.en.apk"), SignerChecks.unreadable(ok))
        val bad = ok + ("split_config.xxhdpi.apk" to setOf(other))
        val msg = SignerChecks.splitProblem(setOf(discord), bad)!!
        assertTrue(msg, "split_config.xxhdpi.apk" in msg && "arm64" !in msg)
        // Without a readable base signer there is nothing to compare with.
        assertEquals(null, SignerChecks.splitProblem(emptySet(), bad))
        assertEquals(null, SignerChecks.unverifiedSplitsProblem(emptyList()))
        val unverified = SignerChecks.unverifiedSplitsProblem(listOf("split_config.en.apk"))!!
        assertTrue(unverified, "split_config.en.apk" in unverified)
    }
}
