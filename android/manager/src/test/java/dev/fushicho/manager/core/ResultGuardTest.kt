// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ResultGuardTest {
    @Test fun noncesAreRandomAndUrlSafe() {
        val a = ResultGuard.newNonce()
        val b = ResultGuard.newNonce()
        assertNotEquals(a, b)
        assertEquals(43, a.length) // 32 bytes, base64url without padding
        assertTrue(a, a.all { it.isLetterOrDigit() || it == '-' || it == '_' })
    }

    @Test fun nonceMatching() {
        val n = ResultGuard.newNonce()
        assertTrue(ResultGuard.nonceMatches(n, n))
        assertTrue(ResultGuard.nonceMatches(n, String(n.toCharArray())))
        assertFalse(ResultGuard.nonceMatches(n, ResultGuard.newNonce()))
        assertFalse(ResultGuard.nonceMatches(n, n.dropLast(1)))
        assertFalse(ResultGuard.nonceMatches(n, null))
        assertFalse(ResultGuard.nonceMatches(null, n))
        assertFalse(ResultGuard.nonceMatches(null, null))
        assertFalse(ResultGuard.nonceMatches("", ""))
    }

    /** An activity opened again from the recent apps gets its first Intent again: that result must not count twice. */
    @Test fun aFinalResultCountsOnce() {
        val install = ResultGuard.newNonce()
        val other = ResultGuard.newNonce()
        var saved: String? = ResultGuard.withNonce(ResultGuard.withNonce(null, other), install)
        // "Waiting for the user" and then the final result carry the same nonce.
        assertTrue(ResultGuard.isWaitingFor(saved, install))
        assertTrue(ResultGuard.isWaitingFor(saved, install))
        saved = ResultGuard.withoutNonce(saved, install)
        assertFalse(ResultGuard.isWaitingFor(saved, install))
        assertTrue(ResultGuard.isWaitingFor(saved, other))
        assertEquals("", ResultGuard.withoutNonce(saved, other))
        assertFalse(ResultGuard.isWaitingFor("", ""))
        assertFalse(ResultGuard.isWaitingFor(null, null))
    }

    @Test fun onlyTheNewestRequestsAreWaitedFor() {
        val nonces = List(6) { ResultGuard.newNonce() }
        val saved = nonces.fold(null as String?) { s, n -> ResultGuard.withNonce(s, n) }
        assertEquals(nonces.takeLast(4), nonces.filter { ResultGuard.isWaitingFor(saved, it) })
    }

    @Test fun onlyTheSystemInstallerMayConfirm() {
        val installers = setOf("com.google.android.packageinstaller")
        assertTrue(ResultGuard.isTrustedConfirmation("com.google.android.packageinstaller", true, installers))
        assertFalse(ResultGuard.isTrustedConfirmation("com.google.android.packageinstaller", false, installers))
        assertFalse(ResultGuard.isTrustedConfirmation("com.evil.app", true, installers))
        assertFalse(ResultGuard.isTrustedConfirmation("com.evil.app", false, installers))
        assertFalse(ResultGuard.isTrustedConfirmation("android", true, installers)) // the chooser
        assertFalse(ResultGuard.isTrustedConfirmation(null, true, installers))
        assertFalse(ResultGuard.isTrustedConfirmation("com.google.android.packageinstaller", true, emptySet()))
    }
}
