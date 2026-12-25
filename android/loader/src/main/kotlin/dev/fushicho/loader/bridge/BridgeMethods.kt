package dev.fushicho.loader.bridge

import dev.fushicho.loader.LoaderInfo
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.FontFiles
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.logic.BridgeProtocol
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.RestartPlan

/** What the bridge needs from the running app (kept as an interface so it can be tested on the JVM). */
interface AppHost {
    /** Discord's versionName, or null if unknown. */
    fun versionName(): String?

    /** Discord's versionCode, or null if unknown. */
    fun versionCode(): Long?

    /**
     * Ends Discord's process and has Android start it again; returns "reopening" or, when it
     * can't reopen and [ifCannotReopen] says so, "closing". Throws when Discord is left running.
     */
    fun restart(ifCannotReopen: RestartPlan.IfCannotReopen): String

    /** Runs Discord's JavaScript again in this process; returns how. Throws if that isn't possible. */
    fun reload(): String
}

/** Newer cores for the settings page ([dev.fushicho.loader.io.CoreUpdates]). None of these waits for a download. */
interface UpdateHost {
    fun state(): Map<String, Any?>
    fun checkNow()
    fun useBuiltIn()
}

/**
 * The bridge methods of docs/architecture.md section 4. [invoke] returns a plain value or throws;
 * the caller turns a throw into `{ error }`.
 */
class BridgeMethods(
    private val fs: HomeFs,
    private val config: ConfigStore,
    private val boot: BootGuard,
    private val host: AppHost,
    private val updates: UpdateHost? = null,
    /** Called on every call: only a core that runs can make one. */
    private val onCall: () -> Unit = {},
    /** Called when Discord finished starting (`boot.ok`). */
    private val onBootOk: () -> Unit = {},
    private val fonts: FontFiles? = null,
) {
    class BridgeException(message: String) : RuntimeException(message)

    val methodNames: List<String> = listOf(
        "bridge.info", "fs.read", "fs.write", "fs.delete", "fs.exists", "fs.list",
        "config.get", "config.set", "boot.ok", "app.restart", "app.reload", "app.info", "log.write",
        "update.state", "update.check", "update.useBuiltIn", "fonts.download",
    )

    /** Calls that wait for the network; the answer comes later, from another thread. */
    fun isSlow(method: Any?): Boolean = method == "fonts.download"

    @Volatile private var firstCallSeen = false

    /** Handles a parsed request and returns the full response map (`{result}` or `{error}`). */
    fun handle(call: BridgeProtocol.Parsed.Call): Map<String, Any?> = try {
        onCall()
        if (!firstCallSeen) {
            firstCallSeen = true
            Logger.i("Bridge: first call from the core (${call.method})")
        }
        BridgeProtocol.result(JsonValues.toPlain(invoke(call.method, call.args)))
    } catch (t: Throwable) {
        Logger.w("Bridge call ${call.method} failed: ${BridgeProtocol.describe(t)}")
        BridgeProtocol.error(BridgeProtocol.describe(t))
    }

    fun invoke(method: String, args: List<Any?>): Any? = when (method) {
        "bridge.info" -> {
            expectArgs(method, args, 0)
            linkedMapOf("version" to LoaderInfo.BRIDGE_VERSION, "loaderVersion" to LoaderInfo.FULL_VERSION)
        }
        "fs.read" -> {
            expectArgs(method, args, 1, "path")
            fs.readText(args[0])
        }
        "fs.write" -> {
            expectArgs(method, args, 2, "path, text")
            refuseConfigFileWhileUnreadable(args[0])
            fs.writeText(args[0], args[1])
            true
        }
        "fs.delete" -> {
            expectArgs(method, args, 1, "path")
            refuseConfigFileWhileUnreadable(args[0])
            fs.delete(args[0])
        }
        "fs.exists" -> {
            expectArgs(method, args, 1, "path")
            fs.exists(args[0])
        }
        "fs.list" -> {
            expectArgs(method, args, 1, "dir")
            fs.list(args[0])
        }
        "config.get" -> {
            expectArgs(method, args, 0)
            config.load()
        }
        "config.set" -> {
            expectArgs(method, args, 1, "config")
            val value = args[0] as? Map<*, *> ?: throw BridgeException("config.set expects an object")
            // The caller's config came from the defaults the loader used instead of the stored one.
            if (config.unreadable) throw BridgeException(ConfigStore.UNREADABLE_MESSAGE)
            @Suppress("UNCHECKED_CAST")
            config.save(JsonValues.toPlain(value) as Map<String, Any?>)
            true
        }
        "log.write" -> {
            expectArgs(method, args, 1, "text")
            val text = args[0] as? String ?: throw BridgeException("log.write needs text")
            // The core's own lines already carry its time and level; keep them as they are.
            text.take(LOG_WRITE_MAX).lineSequence().filter { it.isNotBlank() }.forEach { Logger.i("core | $it") }
            true
        }
        "boot.ok" -> {
            expectArgs(method, args, 0)
            boot.markOk()
            onBootOk()
            true
        }
        "app.restart" -> {
            // No arguments (older cores): as before, Discord closes even when it can't reopen.
            val ifCannotReopen = try {
                RestartPlan.options(args)
            } catch (e: IllegalArgumentException) {
                throw BridgeException(e.message ?: "bad arguments")
            }
            host.restart(ifCannotReopen)
        }
        "app.reload" -> {
            expectArgs(method, args, 0)
            host.reload()
        }
        "app.info" -> {
            expectArgs(method, args, 0)
            val decision = boot.lastDecision
            linkedMapOf(
                "versionName" to host.versionName(),
                "versionCode" to host.versionCode(),
                "safeMode" to decision.safeMode,
                "safeModeReason" to decision.reason,
            )
        }
        "update.state", "update.check", "update.useBuiltIn" -> {
            expectArgs(method, args, 0)
            val u = updates ?: throw BridgeException("updates aren't available")
            if (method == "update.check") u.checkNow()
            if (method == "update.useBuiltIn") u.useBuiltIn()
            u.state()
        }
        "fonts.download" -> {
            expectArgs(method, args, 3, "url, path, sha256")
            (fonts ?: throw BridgeException("fonts aren't available")).download(args[0], args[1], args[2])
        }
        else -> throw BridgeException("unknown method: $method")
    }

    /** While config.json can't be read, it may not be replaced or deleted through `fs.*` either. */
    private fun refuseConfigFileWhileUnreadable(path: Any?) {
        if (!config.unreadable) return
        val target = fs.resolve(path)
        val same = try {
            target.canonicalFile == config.file.canonicalFile
        } catch (_: Throwable) {
            target.absoluteFile == config.file.absoluteFile
        }
        if (same) throw BridgeException(ConfigStore.UNREADABLE_MESSAGE)
    }

    private fun expectArgs(method: String, args: List<Any?>, count: Int, names: String = "") {
        if (args.size != count) {
            throw BridgeException("$method expects ${if (count == 0) "no arguments" else "($names)"}, got ${args.size}")
        }
    }

    private companion object {
        /** Characters of one log.write accepted, so a runaway core can't fill the log file at once. */
        const val LOG_WRITE_MAX = 64_000
    }
}
