// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.os.Process
import dev.fushicho.manager.core.RootCommands
import java.io.File
import java.io.InputStream
import java.util.concurrent.TimeUnit

/**
 * Installs and uninstalls through `su` and `pm` (the "Root" installer in Settings). No dialog
 * appears. Every command comes from [RootCommands] and holds only numbers and checked names; APK
 * data is streamed into `pm install-write ... -` through standard input, so no path is ever put
 * into a shell command. Exit codes and pm's "Success" line are both checked.
 *
 * Call from a background thread: `su` may wait for the root manager's grant dialog.
 */
object RootInstall {
    class Failed(message: String) : Exception(message)

    private const val TIMEOUT_MINUTES = 10L

    /** True if an `su` binary is on the phone. Doesn't run it (that could show a grant prompt). */
    fun available(): Boolean = RootCommands.suPresent(System.getenv("PATH")) { runCatching { File(it).exists() }.getOrDefault(false) }

    private fun userId() = RootCommands.userIdOf(Process.myUid())

    /** Installs [apks] (base first) as one session. Throws [Failed] with pm's reason. */
    fun install(apks: List<File>, log: (String) -> Unit) {
        require(apks.isNotEmpty())
        val create = run(RootCommands.createSession(apks.sumOf { it.length() }, userId()))
        val session = RootCommands.sessionId(create.output)
        if (create.code != 0 || session == null) throw Failed(problem("Couldn't start a root install", create))
        log("Root install session $session")
        try {
            apks.forEachIndexed { i, apk ->
                val write = apk.inputStream().use { input -> run(RootCommands.writeApk(session, RootCommands.splitName(i), apk.length()), input) }
                if (!RootCommands.succeeded(write.code, write.output)) throw Failed(problem("Writing ${apk.name} failed", write))
            }
            val commit = run(RootCommands.commit(session))
            if (!RootCommands.succeeded(commit.code, commit.output)) throw Failed(problem("Install failed", commit))
        } catch (e: Exception) {
            runCatching { run(RootCommands.abandon(session)) }
            throw e
        }
    }

    fun uninstall(packageName: String) {
        val r = run(RootCommands.uninstall(packageName, userId()))
        if (!RootCommands.succeeded(r.code, r.output)) throw Failed(problem("Uninstall failed", r))
    }

    private class Result(val code: Int, val output: String)

    private fun problem(what: String, r: Result): String {
        val reason = RootCommands.failureReason(r.output)
            ?: if (r.code == 1 && r.output.isBlank()) "root access was denied" else r.output.trim().take(300).ifEmpty { "exit code ${r.code}" }
        return "$what: $reason"
    }

    /** Runs `su -c [command]` (no local shell: the arguments go to su as they are), optionally feeding [stdin]. */
    private fun run(command: String, stdin: InputStream? = null): Result {
        val process = try {
            ProcessBuilder("su", "-c", command).redirectErrorStream(true).start()
        } catch (e: Exception) {
            throw Failed("Couldn't run su: ${e.message}")
        }
        val output = StringBuilder()
        val reader = Thread {
            runCatching { process.inputStream.bufferedReader().forEachLine { synchronized(output) { output.append(it).append('\n') } } }
        }.apply { start() }
        try {
            process.outputStream.use { out -> stdin?.copyTo(out, 1 shl 16) }
        } catch (e: Exception) {
            // pm stopped reading (it failed); its output says why.
        }
        if (!process.waitFor(TIMEOUT_MINUTES, TimeUnit.MINUTES)) {
            process.destroy()
            throw Failed("Root command timed out: ${command.substringBefore(' ', command)} ${command.split(' ').getOrNull(1).orEmpty()}")
        }
        reader.join(5000)
        return Result(process.exitValue(), synchronized(output) { output.toString() })
    }
}
