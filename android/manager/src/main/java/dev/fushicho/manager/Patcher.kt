// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import dev.fushicho.manager.core.SigningKey
import org.lsposed.patch.ApkPatcher
import org.lsposed.patch.KeystoreSpec
import org.lsposed.patch.ManifestOverrides
import org.lsposed.patch.PatchSpec
import org.lsposed.patch.util.Logger
import java.io.File

/**
 * Runs LSPatch (JingMatrix/LSPatch v1.2, linked as a library) in "integrated" mode: the Fushicho
 * loader is embedded into Discord, so the patched app needs neither root nor the LSPatch app.
 *
 * LSPatch loads its loader dex and native libraries with `ClassLoader.getResourceAsStream`
 * ("assets/lspatch/..."); the build copies them into this app's assets, where the app class loader
 * finds them as entries of the installed APK.
 */
/**
 * User choices for one patch run.
 * @property sigBypassLevel LSPatch signature bypass level (0 = off, 2 = recommended).
 * @property filesAccess adds LSPatch's DocumentsProvider, which shows Discord's private data folder
 *   in the system Files app. Without root it is the only way to add plugin files or edit
 *   config.json, but it also exposes Discord's login data to that app, so it is opt-in.
 */
data class PatchOptions(val sigBypassLevel: Int, val filesAccess: Boolean) {
    /** For logs: "signature bypass level 2, files access off". */
    fun describe() = "signature bypass level $sigBypassLevel, files access ${if (filesAccess) "on" else "off"}"
}

object Patcher {

    fun interface Progress {
        fun onStage(stage: Logger.Stage, index: Int, total: Int)
    }

    /**
     * Patches [apks] (base first, splits named `split_*`) into [outDir] and returns the outputs.
     * [outDir] is emptied first.
     */
    fun patch(
        apks: List<File>,
        loaderApk: File,
        outDir: File,
        key: SigningKey,
        options: PatchOptions,
        log: (String) -> Unit,
        progress: Progress,
    ): List<File> {
        outDir.deleteRecursively()
        if (!outDir.mkdirs()) throw java.io.IOException("Can't create ${outDir.path}")
        val logger = object : Logger() {
            override fun d(msg: String) { if (verbose) log(msg) }
            override fun i(msg: String) = log(msg)
            override fun e(msg: String) = log("ERROR: $msg")
            override fun stage(stage: Stage, index: Int, total: Int) = progress.onStage(stage, index, total)
        }
        val spec = PatchSpec.builder()
            .apks(apks)
            .outputDir(outDir)
            .modules(listOf(loaderApk))
            .sigBypassLevel(options.sigBypassLevel)
            .manifestOverrides(ManifestOverrides.builder().injectDocumentsProvider(options.filesAccess).build())
            .keystore(KeystoreSpec.of(key.keystore, key.password, key.alias, key.password))
            .forceOverwrite(true)
            .verbose(false)
            .build()
        return ApkPatcher(logger, spec).patch()
    }
}
