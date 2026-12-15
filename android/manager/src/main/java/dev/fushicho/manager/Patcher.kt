// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import dev.fushicho.manager.core.LSPatchLayout
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.PostPatch
import dev.fushicho.manager.core.SigningKey
import org.lsposed.patch.ApkPatcher
import org.lsposed.patch.KeystoreSpec
import org.lsposed.patch.ManifestOverrides
import org.lsposed.patch.PatchSpec
import org.lsposed.patch.util.Logger
import java.io.File

/**
 * User choices for one patch run.
 * @property sigBypassLevel LSPatch signature bypass level (0 = off, 2 = recommended).
 * @property filesAccess adds LSPatch's DocumentsProvider, which shows Discord's private data folder
 *   in the system Files app. Without root it is the only way to add plugin files or edit
 *   config.json, but it also exposes Discord's login data to that app, so it is opt-in.
 * @property appName launcher name of the patched app, or null for Discord's own.
 * @property separatePackage experimental: the package name to install under, next to the
 *   official Discord; null installs over Discord's own package. Checked by [PatchJob] with
 *   [PatchChoices.packageProblem].
 * @property keepApks keep the patched APKs after a successful install ([PatchJob.keptApks]).
 */
data class PatchOptions(
    val sigBypassLevel: Int,
    val filesAccess: Boolean,
    val appName: String? = null,
    val separatePackage: String? = null,
    val keepApks: Boolean = false,
) {
    /** For logs: "signature bypass level 2, files access off, ...". */
    fun describe() = buildString {
        append("signature bypass level $sigBypassLevel, files access ${if (filesAccess) "on" else "off"}")
        appName?.let { append(", app name \"$it\"") }
        separatePackage?.let { append(", beside the official Discord as $it") }
        if (keepApks) append(", keep patched APKs")
    }

    companion object {
        /** The options for what the user chose on the manager's screens. */
        fun from(choices: PatchChoices) = PatchOptions(
            sigBypassLevel = if (choices.sigBypass) LSPatchLayout.DEFAULT_SIG_BYPASS else 0,
            filesAccess = choices.filesAccess,
            appName = PatchChoices.cleanAppName(choices.appName),
            separatePackage = if (choices.besideOfficial) choices.separatePackage.trim() else null,
            keepApks = choices.keepPatchedApks,
        )
    }
}

/**
 * Runs LSPatch (JingMatrix/LSPatch v1.2, linked as a library) in "integrated" mode: the Fushicho
 * loader is embedded into Discord, so the patched app needs neither root nor the LSPatch app.
 *
 * LSPatch loads its loader dex and native libraries with `ClassLoader.getResourceAsStream`
 * ("assets/lspatch/..."); the build copies them into this app's assets, where the app class loader
 * finds them as entries of the installed APK.
 */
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
            .manifestOverrides(
                ManifestOverrides.builder()
                    .injectDocumentsProvider(options.filesAccess)
                    // Sets the application label; launcher activities with a label of their own
                    // get it in [PostPatch].
                    .label(options.appName)
                    .build()
            )
            .keystore(KeystoreSpec.of(key.keystore, key.password, key.alias, key.password))
            .forceOverwrite(true)
            .verbose(false)
            .build()
        return ApkPatcher(logger, spec).patch()
    }

    /**
     * After LSPatch: renames the package of every output for a separate install and sets the
     * launcher name on activities ([PostPatch]). Changed APKs are signed again with [key]. Returns
     * how many APKs were rewritten.
     */
    fun postProcess(
        outputs: List<File>,
        key: SigningKey,
        options: PatchOptions,
        log: (String) -> Unit,
        progress: (index: Int, total: Int) -> Unit,
    ): Int = PostPatch.apply(outputs, options.separatePackage, options.appName, key::apkSigner, log, progress)
}
