package dev.fushicho.loader

import dev.fushicho.loader.bridge.AppHost
import dev.fushicho.loader.bridge.BridgeMethods
import dev.fushicho.loader.bridge.NativeBridge
import dev.fushicho.loader.io.AtomicFiles
import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.io.CoreExtractor
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.PayloadBuilder
import dev.fushicho.loader.logic.ScriptPlan
import dev.fushicho.loader.logic.TweakRunner
import dev.fushicho.loader.tweaks.NativeTweaks
import java.io.File

/**
 * One Fushicho session inside a Discord process: owns the `home` folder, applies native tweaks,
 * installs the bridge and the script injector.
 */
class Fushicho(
    private val packageName: String,
    dataDir: String,
    private val modulePath: String?,
) {
    val home = File(dataDir, "files/fushicho")
    private val pluginsDir = File(home, "plugins")
    private val nativeFile = File(home, "native.js")
    private val coreFile = File(home, "fushicho.js")
    private val devCoreFile = File(home, "dev/fushicho.js")

    private val configStore = ConfigStore(File(home, "config.json"))
    private val bootGuard = BootGuard(File(home, "boot-count"))

    private val host = object : AppHost {
        override fun versionName(): String? = DiscordInfo.versions(packageName)?.first
        override fun versionCode(): Long? = DiscordInfo.versions(packageName)?.second
        override fun restart() = AppRestart.restart()
    }

    fun start(classLoader: ClassLoader) {
        Logger.i("Fushicho loader ${LoaderInfo.VERSION} starting in $packageName")
        if (!home.isDirectory && !home.mkdirs()) Logger.w("Could not create $home")
        if (!pluginsDir.isDirectory) pluginsDir.mkdirs()

        val config = loadConfig()

        step("native tweaks") { TweakRunner.applyAll(NativeTweaks.all, config, classLoader) }
        step("bridge") {
            NativeBridge.install(classLoader, BridgeMethods(HomeFs(home), configStore, bootGuard, host))
        }
        step("script injector") { ScriptInjector(::prepareScripts).install(classLoader) }
    }

    private fun loadConfig(): MutableMap<String, Any?> = try {
        configStore.load()
    } catch (t: Throwable) {
        Logger.e("Could not load the config; using defaults", t)
        ConfigModel.defaults()
    }

    /** Runs right before Discord's bundle loads into a React instance. */
    private fun prepareScripts(): List<ScriptPlan.Script> {
        val config = loadConfig()
        val decision = bootGuard.onInject(ConfigModel.isSafeMode(config))
        if (decision.safeMode) {
            Logger.w("Safe mode (${decision.reason}): packaged core only, no plugins or dev core")
            // The core sees the effective state for this boot only; config.json is unchanged.
            config[ConfigModel.SAFE_MODE] = true
        }

        // Safe mode still loads the packaged core so the user can turn safe mode off in Discord;
        // the core keeps plugins and JS tweaks off. The dev core is never used in safe mode.
        val corePath = selectCore(config, allowDevCore = !decision.safeMode)

        val versions = DiscordInfo.versions(packageName)
        val payload = PayloadBuilder.build(
            loaderVersion = LoaderInfo.VERSION,
            bridgeVersion = LoaderInfo.BRIDGE_VERSION,
            config = config,
            versionName = versions?.first,
            versionCode = versions?.second,
            homePath = home.absolutePath,
            pluginsPath = pluginsDir.absolutePath,
            safeModeReason = decision.reason,
        )
        AtomicFiles.writeText(nativeFile, payload)

        val pluginNames = if (corePath == null || decision.safeMode) emptyList() else pluginsDir.list()?.filter { File(pluginsDir, it).isFile }.orEmpty()
        return ScriptPlan.build(nativeFile.absolutePath, corePath, pluginsDir.absolutePath, pluginNames, decision.safeMode)
    }

    /** The core to run: `home/dev/fushicho.js` when devCore is on and it exists, else the packaged one. */
    private fun selectCore(config: Map<String, Any?>, allowDevCore: Boolean): String? {
        if (allowDevCore && ConfigModel.isDevCore(config)) {
            if (devCoreFile.isFile) {
                Logger.w("devCore is on: loading ${devCoreFile.absolutePath}")
                return devCoreFile.absolutePath
            }
            Logger.w("devCore is on but ${devCoreFile.absolutePath} is missing; using the packaged core")
        }
        val ok = try {
            if (modulePath != null && File(modulePath).isFile) {
                CoreExtractor.fromApk(File(modulePath), LoaderInfo.CORE_ASSET, coreFile)
            } else {
                CoreExtractor.fromStream({ Fushicho::class.java.classLoader?.getResourceAsStream(LoaderInfo.CORE_ASSET) }, coreFile)
            }
        } catch (t: Throwable) {
            Logger.e("Could not extract the core", t)
            false
        }
        return when {
            ok -> coreFile.absolutePath
            coreFile.isFile -> {
                Logger.w("Using the previously extracted core")
                coreFile.absolutePath
            }
            else -> {
                Logger.e("No core available; Discord loads without Fushicho")
                null
            }
        }
    }

    private inline fun step(name: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Logger.e("Startup step '$name' failed and was skipped", t)
        }
    }
}
