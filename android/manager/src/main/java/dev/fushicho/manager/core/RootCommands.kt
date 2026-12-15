// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * Shell commands for installing with root. Each command is run as `su -c <command>` with no
 * shell-visible user input: APK data goes in through standard input (`install-write ... -`, the
 * way `adb install` streams), so no file path is ever put into a command line. Every other part
 * is a number or a name checked against a strict pattern here. Pure, unit-tested.
 */
object RootCommands {
    /** Where `su` usually is, beside the directories in PATH (Magisk, KernelSU, APatch, older SuperSU). */
    val SU_DIRS = listOf(
        "/system/bin", "/system/xbin", "/sbin", "/su/bin", "/debug_ramdisk", "/data/adb/ksu/bin", "/data/adb/ap/bin",
        "/system/sbin", "/vendor/bin",
    )

    /** True if an `su` binary is in [path] (the PATH value) or one of [SU_DIRS]. [exists] checks one file. */
    fun suPresent(path: String?, exists: (String) -> Boolean): Boolean {
        val dirs = (path.orEmpty().split(':') + SU_DIRS).map { it.trimEnd('/') }.filter { it.startsWith("/") }.distinct()
        return dirs.any { exists("$it/su") }
    }

    private val PACKAGE = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")
    private val SPLIT_NAME = Regex("^[A-Za-z0-9_.-]{1,64}$")

    fun isSafePackage(name: String) = name.length <= 255 && PACKAGE.matches(name)

    /** `pm install-create`: replace an existing app, for the given Android user, with the total size known. */
    fun createSession(totalBytes: Long, userId: Int): String {
        require(totalBytes > 0) { "Nothing to install" }
        require(userId >= 0)
        return "pm install-create -r --user $userId -S $totalBytes"
    }

    /** `pm install-write` of one APK read from standard input. */
    fun writeApk(sessionId: Int, splitName: String, sizeBytes: Long): String {
        require(sessionId > 0 && sizeBytes > 0)
        require(SPLIT_NAME.matches(splitName) && !splitName.startsWith("-")) { "Unsafe split name" }
        return "pm install-write -S $sizeBytes $sessionId $splitName -"
    }

    /** Names for the APKs inside the session: unique, safe, in order (base first). */
    fun splitName(index: Int): String = "fushicho_$index.apk"

    fun commit(sessionId: Int): String { require(sessionId > 0); return "pm install-commit $sessionId" }

    fun abandon(sessionId: Int): String { require(sessionId > 0); return "pm install-abandon $sessionId" }

    fun uninstall(packageName: String, userId: Int): String {
        require(isSafePackage(packageName)) { "Unsafe package name" }
        require(userId >= 0)
        return "pm uninstall --user $userId $packageName"
    }

    /** The session id in `Success: created install session [1234]`, or null. */
    fun sessionId(output: String): Int? =
        Regex("""created install session \[(\d{1,10})]""").find(output)?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it > 0 }

    /** `pm` reports success with a line that is exactly "Success" (or starts with "Success:"). */
    fun succeeded(exitCode: Int, output: String): Boolean =
        exitCode == 0 && output.lineSequence().any { val t = it.trim(); t == "Success" || t.startsWith("Success:") }

    /** The `Failure [INSTALL_FAILED_...]` reason from pm's output, for the user. */
    fun failureReason(output: String): String? =
        Regex("""Failure \[([^\]]+)]""").find(output)?.groupValues?.get(1)
            ?: output.lineSequence().map { it.trim() }.firstOrNull { it.startsWith("Error") || it.startsWith("Failure") }

    /** Android user id of an app uid (UserHandle.PER_USER_RANGE is 100000). */
    fun userIdOf(uid: Int): Int = uid / 100_000
}
