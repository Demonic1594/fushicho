// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/**
 * Checks for PackageInstaller results (pure logic, unit-tested).
 *
 * The launcher activity is exported, so any app can send it an Intent. A forged "install result"
 * with STATUS_PENDING_USER_ACTION would otherwise make the manager start an Intent of the sender's
 * choosing with the manager's identity (intent redirection). Results are therefore only accepted
 * when they carry the random nonce of a request this manager made (the nonce lives only in the
 * PendingIntent and in app-private storage), and the confirmation Intent is only launched when it
 * resolves to the platform's own (system) package installer.
 */
object ResultGuard {
    /** A fresh random token for one install or uninstall request. */
    fun newNonce(random: SecureRandom = SecureRandom()): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(random::nextBytes))

    /** Constant-time comparison; a missing or empty nonce never matches. */
    fun nonceMatches(expected: String?, received: String?): Boolean {
        if (expected.isNullOrEmpty() || received.isNullOrEmpty()) return false
        return MessageDigest.isEqual(expected.toByteArray(Charsets.UTF_8), received.toByteArray(Charsets.UTF_8))
    }

    /**
     * Whether a STATUS_PENDING_USER_ACTION confirmation may be started.
     *
     * @param resolvedPackage the package the confirmation Intent resolves to (null: nothing).
     * @param resolvedIsSystemApp whether that package is a system app.
     * @param systemInstallers the system apps that handle install/uninstall requests on this phone.
     */
    fun isTrustedConfirmation(resolvedPackage: String?, resolvedIsSystemApp: Boolean, systemInstallers: Set<String>): Boolean =
        resolvedPackage != null && resolvedIsSystemApp && resolvedPackage in systemInstallers
}
