// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The manifest changes LSPatch can't make, applied to its outputs (base and every split):
 * a new package name for "install beside the official Discord" ([ManifestRewriter]) and the
 * launcher name on activities. Each APK whose manifest changes is written again and signed with
 * the manager's key ([ApkRewriter]); the others are left as LSPatch wrote them.
 */
object PostPatch {
    /** Whether [apply] has anything to do for these choices. */
    fun needed(newPackage: String?, label: String?) = newPackage != null || label != null

    /** How many bytes of the unpatched APKs ([base], and [all] with the base) are in APKs that [apply] writes again. */
    fun rewrittenBytes(newPackage: String?, label: String?, base: Long, all: Long): Long = when {
        newPackage != null -> all
        label != null -> base
        else -> 0
    }

    /**
     * Rewrites [apks] in place. [key] is only read when an APK changes. Returns how many APKs were
     * rewritten.
     * @throws ManifestRewriteException when a manifest can't be rewritten or the set is inconsistent.
     */
    fun apply(
        apks: List<File>,
        newPackage: String?,
        label: String?,
        key: () -> ApkSigningKey,
        log: (String) -> Unit,
        progress: (index: Int, total: Int) -> Unit = { _, _ -> },
    ): Int {
        if (!needed(newPackage, label) || apks.isEmpty()) return 0
        val edit = ManifestEdit(newPackage = newPackage, label = label)
        val plans = apks.map { apk ->
            val manifest = try {
                ApkRewriter.readEntry(apk, ApkRewriter.MANIFEST)
            } catch (e: IOException) {
                null
            } ?: throw ManifestRewriteException("${apk.name} has no readable AndroidManifest.xml")
            apk to ManifestRewriter.rewrite(manifest, edit)
        }
        val packages = plans.map { it.second.oldPackage }.distinct()
        if (packages.size != 1) {
            throw ManifestRewriteException("The APK files are not one app: they name ${packages.joinToString()}.")
        }
        if (plans.count { it.second.isBase } != 1) {
            throw ManifestRewriteException("Expected exactly one base APK among ${apks.size} file(s).")
        }
        val changed = plans.filter { it.second.changed }
        if (changed.isEmpty()) return 0
        val signer by lazy(key)
        changed.forEachIndexed { i, (apk, rewrite) ->
            progress(i + 1, changed.size)
            log("${apk.name}: ${rewrite.notes.joinToString("; ")}")
            val tmp = File(apk.parentFile, apk.name + ".rewrite")
            try {
                ApkRewriter.rewrite(apk, tmp, rewrite.bytes, signer)
                Files.move(tmp.toPath(), apk.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } finally {
                tmp.delete()
            }
        }
        return changed.size
    }
}
