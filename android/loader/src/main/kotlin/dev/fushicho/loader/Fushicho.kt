package dev.fushicho.loader

import dev.fushicho.loader.bridge.AppHost
import dev.fushicho.loader.bridge.BridgeMethods
import dev.fushicho.loader.bridge.NativeBridge
import dev.fushicho.loader.io.AtomicFiles
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.CoreUpdates
import dev.fushicho.loader.io.CounterFile
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.ExitReasons
import dev.fushicho.loader.io.FastCoreFiles
import dev.fushicho.loader.io.FontFiles
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.io.Http
import dev.fushicho.loader.io.NativeStartGuard
import dev.fushicho.loader.io.PlainCore
import android.os.Build
import dev.fushicho.loader.diagnostics.HookCheck
import dev.fushicho.loader.diagnostics.NetworkProbe
import dev.fushicho.loader.logic.BundleIdentity
import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.CoreUpdatePlan
import dev.fushicho.loader.logic.CrashFiles
import dev.fushicho.loader.logic.LogFile
import dev.fushicho.loader.logic.NativeTweakGuard
import dev.fushicho.loader.logic.TeeSink
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.Repackaged
import dev.fushicho.loader.logic.RestartPlan
import dev.fushicho.loader.logic.SafeModePolicy
import dev.fushicho.loader.logic.ScriptPlan
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakResult
import dev.fushicho.loader.logic.TweakRunner
import dev.fushicho.loader.tweaks.FastCore
import dev.fushicho.loader.tweaks.NativeTweaks
import dev.fushicho.loader.tweaks.PinReactNative
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * One Fushicho session inside a Discord process: owns the `home` folder, applies native tweaks,
 * installs the bridge and the script injector.
 */
class Fushicho(
    private val packageName: String,
    dataDir: String,
    private val modulePath: String?,
    /** The app's icon resource id, used to find Discord's resource package in a separate copy. */
    private val appIcon: Int = 0,
) {
    val home = File(dataDir, "files/fushicho")
    private val pluginsDir = File(home, "plugins")
    private val nativeFile = File(home, "native.js")
    private val devCoreFile = File(home, "dev/fushicho.js")
    private val themesDir = File(home, "themes")

    private val configStore = ConfigStore(File(home, "config.json"))
    private val fastCore = FastCoreFiles(home, modulePath?.let(::File))
    private val plainCore = PlainCore(modulePath?.let(::File), LoaderInfo.CORE_ASSET, File(home, "fushicho.js")) {
        Fushicho::class.java.classLoader?.getResourceAsStream(LoaderInfo.CORE_ASSET)
    }
    private val bootGuard = BootGuard(File(home, "boot-count"), ExitReasons)
    private val packagedCores = modulePath?.let(::File)
    private val coreUpdates = CoreUpdates(
        home,
        CoreUpdatePlan.Info(LoaderInfo.BUILD, LoaderInfo.FULL_VERSION, LoaderInfo.CONTRACT, LoaderInfo.BUILD),
        LoaderInfo.UPDATE_CERTIFICATE,
        { name, limit, into -> Http.download(LoaderInfo.UPDATE_URL + name, limit, into) },
    )
    private val checkingForUpdates = AtomicBoolean()

    /** `System.currentTimeMillis()` when the loader started in this process (the payload's `startedAt`). */
    private val startedAt = System.currentTimeMillis()

    /** Starts that applied native tweaks and then died before Discord's bundle loaded (see [NativeTweakGuard]). */
    private val nativeGuard = NativeStartGuard(CounterFile(File(home, "native-pending")), ExitReasons)

    /** The theme that is on, in what Discord draws natively. */
    private val nativeTheme = NativeTheme(themesDir)

    /** The fonts that are on. */
    private val customFonts = CustomFonts(home)

    /** Discord's class loader once this start may hook for a theme, see [applyNativeTweaks]. */
    private var themeHooks: ClassLoader? = null

    /** What the native tweaks did at start; refreshed (not replaced) each time native.js is built. */
    @Volatile
    private var nativeOutcomes: List<TweakRunner.Outcome> = emptyList()

    @Volatile
    private var loggedSummary: String? = null
    private val loggedDetails = java.util.concurrent.ConcurrentHashMap<String, String>()

    private val host = object : AppHost {
        override fun versionName(): String? = DiscordInfo.versions(packageName)?.first
        override fun versionCode(): Long? = DiscordInfo.versions(packageName)?.second
        override fun restart(ifCannotReopen: RestartPlan.IfCannotReopen) = AppRestart.restart(ifCannotReopen)
        override fun reload() = ReactReload.reload()
    }

    /** Native recovery: launcher shortcut, two-finger hold, safe-mode notice (Recovery.kt). */
    private val recovery = Recovery(configStore, { host.reload() }, { host.restart(RestartPlan.IfCannotReopen.CLOSE) })

    /** Whether the JS -> loader bridge is hooked; without it `boot.ok` can never arrive. */
    @Volatile
    private var bridgeInstalled = false

    fun start(classLoader: ClassLoader) {
        if (!home.isDirectory && !home.mkdirs()) Logger.w("Could not create $home")
        startLogFiles()
        Logger.i("Fushicho loader ${LoaderInfo.FULL_VERSION} starting in $packageName")
        if (!pluginsDir.isDirectory) pluginsDir.mkdirs()

        val config = loadConfig { configStore.load() }

        if (Repackaged.isRepackaged(packageName, LoaderInfo.TARGET_PACKAGES)) {
            step("separate copy") { RepackagedHooks.install(packageName, appIcon, classLoader) }
        }
        step("hook check") { HookCheck.run() }
        step("native tweaks") { applyNativeTweaks(config, classLoader) }
        step("bridge") {
            bridgeInstalled = NativeBridge.install(classLoader, bridgeMethods())
        }
        step("script injector") { ScriptInjector(::precompiledFailed, ::prepareScripts).install(classLoader) }
        step("bundle info") { DiscordBundle.install(classLoader) }
        step("network probe") { NetworkProbe.install(classLoader) }
        step("recovery") { recovery.install() }
        step("leftover files") { sweepLeftovers() }
    }

    /**
     * Applies the native tweaks, unless the starts before this one failed (then each enabled tweak
     * reports "error" with the reason, and the user can switch the culprit off from Discord).
     */
    private fun applyNativeTweaks(config: Map<String, Any?>, classLoader: ClassLoader) {
        val skip = nativeGuard.begin(bootGuard.readCount())
        if (skip != null) Logger.w("Native tweaks $skip")
        confirmStartLater()
        PinReactNative.dataDir = home.parentFile?.parentFile
        nativeOutcomes = TweakRunner.applyAll(NativeTweaks.all, config, classLoader, skip)
        nativeOutcomes.forEach { loggedDetails[it.id] = TweakReport.detail(it) }
        logNativeSummary(nativeOutcomes)
        // Its hooks are native changes too: not after starts that failed, nor in safe mode.
        if (skip == null) themeHooks = classLoader
        if (!ConfigModel.isSafeMode(config)) nativeTheme.use(ConfigModel.activeTheme(config), themeHooks)
        if (skip == null && !ConfigModel.isSafeMode(config)) step("fonts") { customFonts.install() }
    }

    private fun bridgeMethods(): BridgeMethods {
        val fs = HomeFs(home)
        return BridgeMethods(fs, configStore, bootGuard, host, coreUpdates, ::coreHeard, coreUpdates::bootOk, FontFiles(fs, Http::download))
    }

    /** The colours of the theme that is on for the core, and the same theme natively; none in safe mode. */
    private fun themeForCore(config: Map<String, Any?>, safeMode: Boolean): String? = try {
        val key = if (safeMode) null else ConfigModel.activeTheme(config)
        // Again here: a reload of Discord's JavaScript may start with another theme than the app did.
        nativeTheme.use(key, themeHooks)
        val file = File(themesDir, "active.json")
        if (key != null && file.isFile && file.length() <= MAX_THEME_BYTES) file.readText(Charsets.UTF_8) else null
    } catch (t: Throwable) {
        Logger.e("Could not read the theme; Discord's own colours are used", t)
        null
    }

    /**
     * Clears the start guard once this process has kept running for a while, also when it never
     * loads Discord's bundle (a background start for a push notification or a sync job).
     */
    private fun confirmStartLater() {
        try {
            val thread = Thread({
                try {
                    Thread.sleep(NativeTweakGuard.CONFIRM_AFTER_MS)
                } catch (_: InterruptedException) {
                    return@Thread
                }
                if (nativeGuard.confirm()) {
                    Logger.i("Native tweaks: Discord kept running ${NativeTweakGuard.CONFIRM_AFTER_MS / 1000} s without loading its bundle yet; start guard cleared")
                }
            }, "fushicho-start-guard")
            thread.isDaemon = true
            thread.start()
        } catch (t: Throwable) {
            Logger.w("Could not start the start guard's timer", t)
        }
    }

    /** Removes what an earlier process left when it ended in the middle of a write, off the main thread. */
    private fun sweepLeftovers() {
        val thread = Thread({
            try {
                val removed = AtomicFiles.sweep(home, before = startedAt)
                if (removed > 0) Logger.i("Removed $removed unfinished file(s) of an earlier start")
            } catch (t: Throwable) {
                Logger.w("Could not remove unfinished files", t)
            }
        }, "fushicho-sweep")
        thread.isDaemon = true
        thread.priority = Thread.MIN_PRIORITY
        thread.start()
    }

    /**
     * Logs `native tweaks: id=state ...` when it differs from the last one logged (normally once
     * per start), and a tweak's detail line again when it hooked more since.
     */
    private fun logNativeSummary(outcomes: List<TweakRunner.Outcome>) {
        for (o in outcomes) {
            val detail = TweakReport.detail(o)
            if (loggedDetails.put(o.id, detail) != detail) Logger.i(detail)
        }
        val line = TweakReport.summary(outcomes)
        if (line != loggedSummary) {
            loggedSummary = line
            Logger.i(line)
        }
    }

    /** The payload's `nativeTweaks`, with tweaks that hooked more since start brought up to date. */
    private fun nativeTweaksPayload(): Map<String, Any?> = try {
        // Discord got as far as loading its bundle: the native tweaks didn't stop its start.
        nativeGuard.confirm()
        val outcomes = TweakRunner.refresh(NativeTweaks.all, nativeOutcomes)
        logNativeSummary(outcomes)
        TweakReport.payload(outcomes)
    } catch (t: Throwable) {
        Logger.e("Could not report the native tweaks", t)
        emptyMap()
    }

    private val logsDir = File(home, "logs")

    /** What every log file and crash report starts with. */
    private fun environment(): List<String> = listOf(
        "Loader: ${LoaderInfo.FULL_VERSION}",
        // Discord's version can't be read this early; it is logged when the bundle loads.
        "App: $packageName",
        "Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), ${Build.MANUFACTURER} ${Build.MODEL}",
        "ABI: ${Build.SUPPORTED_ABIS.joinToString()}",
    )

    /**
     * Mirrors the log into files/fushicho/logs/loader.log and saves Java crashes there, so both can
     * be read on the phone. A failure here only loses the files; logcat still has everything.
     */
    private fun startLogFiles() {
        try {
            val file = LogFile(logsDir)
            file.start("Fushicho loader log\n" + environment().joinToString("\n"))
            Logger.sink = TeeSink(Logger.sink, file)
        } catch (t: Throwable) {
            Logger.w("Could not start the log file", t)
        }
        try {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler(CrashFiles.handler(logsDir, previous, ::environment))
        } catch (t: Throwable) {
            Logger.w("Could not install the crash saver", t)
        }
    }

    private inline fun loadConfig(read: () -> MutableMap<String, Any?>): MutableMap<String, Any?> = try {
        read()
    } catch (t: Throwable) {
        Logger.e("Could not load the config; using defaults", t)
        ConfigModel.defaults()
    }

    /** Runs right before Discord's bundle loads into a React instance. */
    private fun prepareScripts(): List<ScriptPlan.Script> {
        // The payload carries config.json exactly as stored; the effective safe mode for this
        // boot is passed only as safeModeReason ("user", "crash-loop" or "config-unreadable"),
        // from which the core derives it. Nothing here writes safe mode into the config. If
        // config.json exists but could not be read, `config` is the defaults, this boot runs in
        // safe mode and the store refuses to save until it can read the file again.
        val config = loadConfig { configStore.loadForNewCore() }

        val devCore = devCorePath(config)
        // A newer core than the app's own, if one was downloaded. Without the bridge it could never
        // say that it works, and would count as failed.
        val update = if (bridgeInstalled) coreUpdates.choose(lastStartCrashed = bootGuard.readCount() > 0) else null
        takeCoreFrom(update ?: packagedCores)
        val packagedCore = plainCore.find()
        // A start that can never send boot.ok (no bridge, or no core at all) must not count
        // toward the crash loop, or a healthy Discord would end up in safe mode.
        val countable = SafeModePolicy.countsTowardCrashLoop(bridgeInstalled, devCore, packagedCore)
        if (!countable) Logger.w("This start cannot confirm boot.ok (bridge installed: $bridgeInstalled); not counted toward crash-loop protection")
        val decision = bootGuard.onInject(ConfigModel.isSafeMode(config), countable, configStore.unreadable)
        if (decision.safeMode) {
            Logger.w("Safe mode (${decision.reason}): native.js and the built-in core only, no plugins or dev core")
        }
        if (decision.safeMode && update != null) {
            coreUpdates.notUsed("safe mode runs the built-in core")
            takeCoreFrom(packagedCores)
            plainCore.find()
        }
        if (checkingForUpdates.compareAndSet(false, true)) {
            coreUpdates.keepChecking(FIRST_UPDATE_CHECK_MS) { ConfigModel.isAutoUpdate(configStore.load()) && !configStore.unreadable }
        }
        recovery.onInjected(decision.safeMode, decision.reason)

        // Safe mode still loads the packaged core so the user can turn safe mode off in Discord;
        // the core keeps plugins and JS tweaks off. The dev core is never used in safe mode.
        val chosenCore = SafeModePolicy.chooseCore(devCore, packagedCore, decision.safeMode)
        val corePath = precompiled(chosenCore, decision.safeMode)
            ?: if (chosenCore == packagedCore) plainCore.verify() else chosenCore
        if (corePath == null) Logger.e("No core available; Discord loads without Fushicho")

        val versions = DiscordInfo.versions(packageName)
        Logger.i("Discord ${versions?.first ?: "?"} (${versions?.second ?: "?"}), safe mode: ${decision.reason ?: "off"}")
        val theme = themeForCore(config, decision.safeMode)
        val payload = PayloadBuilder.build(
            loaderVersion = LoaderInfo.FULL_VERSION,
            bridgeVersion = LoaderInfo.BRIDGE_VERSION,
            config = config,
            versionName = versions?.first,
            versionCode = versions?.second,
            bundle = DiscordBundle.current()?.let(BundleIdentity::payload),
            homePath = home.absolutePath,
            pluginsPath = pluginsDir.absolutePath,
            safeModeReason = decision.reason,
            nativeTweaks = nativeTweaksPayload(),
            startedAt = startedAt,
            syscolors = SystemColorsReader.get(),
            theme = theme,
            nativeTheme = nativeTheme.note,
            lastStartCrashed = bootGuard.takeCrash(),
            nativeFonts = customFonts.note?.let { linkedMapOf("key" to customFonts.key, "note" to it) },
        )
        AtomicFiles.writeText(nativeFile, payload, sync = false)

        val pluginNames = if (corePath == null || decision.safeMode) emptyList() else pluginsDir.list()?.filter { File(pluginsDir, it).isFile }.orEmpty()
        return ScriptPlan.build(nativeFile.absolutePath, corePath, pluginsDir.absolutePath, pluginNames, decision.safeMode, chosenCore.takeIf { it != corePath })
    }

    private fun takeCoreFrom(source: File?) {
        plainCore.source = source
        fastCore.source = source
    }

    /** Any call from the core: it runs, whichever core it is. */
    private fun coreHeard() {
        fastCore.confirm()
        coreUpdates.heard()
    }

    /**
     * The precompiled core to run in place of the packaged one ([core]), or null to run [core]
     * itself. Safe mode and the dev core always run plain JavaScript.
     */
    private fun precompiled(core: String?, safeMode: Boolean): String? {
        fastCore.notUsed()
        if (!FastCore.wanted(nativeOutcomes)) {
            // Switched off (not skipped after failed starts): the next time it is on it tries again.
            if (nativeOutcomes.any { it.id == FastCore.id && !it.enabled }) fastCore.forget()
            return null
        }
        if (safeMode || core != plainCore.target.absolutePath) {
            FastCore.result = TweakResult(note = if (safeMode) "safe mode runs the plain core" else "the dev core runs instead")
            return null
        }
        val path = fastCore.choose(DiscordBundle.bytecodeVersion(), canConfirm = bridgeInstalled)
        FastCore.result = fastCore.result
        return path
    }

    /** React Native couldn't load the precompiled core; the plain one runs in this start. */
    private fun precompiledFailed() {
        plainCore.verify()
        fastCore.notUsed()
        FastCore.result = TweakResult(note = "the precompiled core could not be loaded; the plain core is used")
    }

    /** `home/dev/fushicho.js` when devCore is on and the file exists, else null. */
    private fun devCorePath(config: Map<String, Any?>): String? {
        if (!ConfigModel.isDevCore(config)) return null
        if (devCoreFile.isFile) {
            Logger.w("devCore is on: ${devCoreFile.absolutePath} is used unless this boot is in safe mode")
            return devCoreFile.absolutePath
        }
        Logger.w("devCore is on but ${devCoreFile.absolutePath} is missing; using the packaged core")
        return null
    }

    private inline fun step(name: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Logger.e("Startup step '$name' failed and was skipped", t)
        }
    }

    private companion object {
        const val MAX_THEME_BYTES = 2 * 1024 * 1024L

        /** Discord is busy when it starts; an update is for the next start anyway. */
        const val FIRST_UPDATE_CHECK_MS = 30_000L
    }
}
