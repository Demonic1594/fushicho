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
