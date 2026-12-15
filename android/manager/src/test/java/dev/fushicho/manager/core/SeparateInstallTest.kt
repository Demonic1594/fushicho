// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.ApkSigner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.util.Date
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Planning and post-processing for "install beside the official Discord". */
class SeparateInstallTest {
    @get:Rule val tmp = TemporaryFolder()
    private val random = SecureRandom()
    private val ours = "aa".repeat(32)
    private val discordKey = "bb".repeat(32)
    private val copyPkg = PatchChoices.DEFAULT_SEPARATE_PACKAGE

    private fun official(code: Long = 100, patched: Boolean = false, loader: String? = null, signer: String = discordKey) =
        InstalledDiscord("com.discord", "1", code, patched, loader, setOf(signer))

    private fun copy(code: Long = 100, signer: String = ours) =
        InstalledDiscord(copyPkg, "1", code, true, "0.1.0", setOf(signer), originalPackage = "com.discord")

    private fun ok(p: Planned<SeparatePlan>) = (p as Planned.Ok).value

    @Test fun firstSeparateInstallKeepsTheOfficialApp() {
        val p = ok(InstallPlans.forSeparateFromInstalled(official(), null, ours))
        assertFalse(p.fromCopy)
        assertEquals("com.discord", p.source.packageName)
        assertEquals(DiscordState.OFFICIAL, p.plan.state)
        assertFalse(p.plan.needsUninstall)
        assertFalse(p.plan.repatchFromInstalled)
        assertEquals(DiscordState.NOT_INSTALLED, p.target.state)
    }

    @Test fun ourPatchedDiscordCanBeTheSourceToo() {
        val p = ok(InstallPlans.forSeparateFromInstalled(official(patched = true, loader = "0.1.0", signer = ours), null, ours))
        assertTrue(p.plan.repatchFromInstalled)
        assertFalse(p.plan.needsUninstall)
    }

    @Test fun updatingTheCopyWorksLikeUpdatingOurs() {
        // Newer copy than the official app (or no official app): re-patched from the originals inside it.
        val p = ok(InstallPlans.forSeparateFromInstalled(official(code = 90), copy(code = 100), ours))
        assertTrue(p.fromCopy)
        assertTrue(p.plan.repatchFromInstalled)
        assertFalse(p.plan.needsUninstall)
        assertEquals(DiscordState.FUSHICHO_OURS, p.target.state)
        assertTrue(ok(InstallPlans.forSeparateFromInstalled(null, copy(), ours)).fromCopy)
        // A newer official app (or the same version) is the source; the copy is still updated in place.
        val q = ok(InstallPlans.forSeparateFromInstalled(official(code = 100), copy(code = 100), ours))
        assertFalse(q.fromCopy)
        assertFalse(q.plan.needsUninstall)
    }

    @Test fun aCopySignedWithAnotherKeyIsReplacedNotTheOfficialApp() {
        val p = ok(InstallPlans.forSeparateFromInstalled(official(), copy(signer = discordKey), ours))
        assertTrue(p.plan.needsUninstall)
        assertEquals(DiscordState.FUSHICHO_OTHER_KEY, p.target.state)
        assertEquals("com.discord", p.source.packageName)
    }

    @Test fun nothingInstalled() {
        assertTrue((InstallPlans.forSeparateFromInstalled(null, null, ours) as Planned.Error).message.contains("isn't installed"))
    }

    @Test fun filesForTheCopy() {
        assertFalse(InstallPlans.forSeparateTarget(null, ours).needsUninstall)
        assertFalse(InstallPlans.forSeparateTarget(copy(), ours).needsUninstall)
        assertTrue(InstallPlans.forSeparateTarget(copy(signer = discordKey), ours).needsUninstall)
        val plan = InstallPlans.forSeparateTarget(copy(code = 200), ours)
        assertTrue(InstallPlans.downgradeProblem(copy(code = 200), plan, 100)!!.contains("older"))
    }

    @Test fun installErrorsForCollisions() {
        assertTrue(InstallStatus.describe(1, "INSTALL_FAILED_CONFLICTING_PROVIDER: x").contains("package name"))
        assertTrue(InstallStatus.describe(1, "INSTALL_FAILED_DUPLICATE_PERMISSION: x").contains("package name"))
    }

    // ------------------------------------------------------------------ PostPatch on a split set

    private fun signedApk(name: String, manifest: ByteArray, extra: Map<String, ByteArray> = emptyMap()): File {
        val unsigned = File(tmp.root, "$name.unsigned")
        ZipOutputStream(unsigned.outputStream()).use { zip ->
            zip.putNextEntry(ZipEntry("AndroidManifest.xml"))
            zip.write(manifest)
            for ((n, d) in extra) {
                zip.putNextEntry(ZipEntry(n))
                zip.write(d)
            }
        }
        val k = key("lspatch")
        val out = File(tmp.root, name)
        ApkSigner.Builder(listOf(ApkSigner.SignerConfig.Builder("x", k.privateKey, k.certificates).build()))
            .setInputApk(unsigned).setOutputApk(out).setMinSdkVersion(28).setV1SigningEnabled(false).build().sign()
        unsigned.delete()
        return out
    }

    private fun key(name: String): ApkSigningKey {
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, random) }.generateKeyPair()
        return ApkSigningKey(pair.private, listOf(SelfSignedCertificate.create(pair, "CN=$name", Date(), random)))
    }

    private fun packageOf(apk: File) = ManifestRewriter.packageOf(ApkRewriter.readEntry(apk, "AndroidManifest.xml")!!)

    @Test fun renamesEveryApkOfTheSetAndSignsThemWithOneKey() {
        val base = signedApk("base-1-lspatched.apk", TestManifests.discordBase(), mapOf("classes.dex" to ByteArray(10)))
        val split1 = signedApk("split_config.arm64_v8a-1-lspatched.apk", TestManifests.split(), mapOf("lib/arm64-v8a/libx.so" to ByteArray(100)))
        val split2 = signedApk("split_config.en-1-lspatched.apk", TestManifests.split(split = "config.en"))
        val ours = key("fushicho")
        var keyReads = 0
        val logs = mutableListOf<String>()
        val n = PostPatch.apply(listOf(base, split1, split2), copyPkg, "Fushicho", { keyReads++; ours }, logs::add)
        assertEquals(3, n)
        assertEquals(1, keyReads)
        val expected = setOf(Checksums.sha256(ours.certificates.single().encoded))
        for (apk in listOf(base, split1, split2)) {
            assertEquals(apk.name, copyPkg, packageOf(apk))
            assertEquals(apk.name, expected, ApkSignatures.verifiedSigners(apk, 28))
        }
        assertFalse(File(tmp.root, base.name + ".rewrite").exists())
        assertTrue(logs.first().contains("package com.discord -> $copyPkg"))
    }

    @Test fun appNameAloneLeavesSplitsAsLSPatchWroteThem() {
        val base = signedApk("base.apk", TestManifests.discordBase())
        val split = signedApk("split_config.en.apk", TestManifests.split(split = "config.en"))
        val splitBytes = split.readBytes()
        val n = PostPatch.apply(listOf(base, split), null, "Fushicho", { key("k") }, {})
        assertEquals(1, n)
        assertTrue(splitBytes.contentEquals(split.readBytes()))
        assertEquals("com.discord", packageOf(base))
        assertEquals(0, PostPatch.apply(listOf(base, split), null, null, { fail("no key needed"); key("k") }, {}))
    }

    @Test fun refusesMixedSets() {
        val base = signedApk("base.apk", TestManifests.discordBase())
        val foreign = signedApk("split_x.apk", TestManifests.split(pkg = "com.other"))
        try {
            PostPatch.apply(listOf(base, foreign), copyPkg, null, { key("k") }, {})
            fail("a set naming two packages must be refused")
        } catch (e: ManifestRewriteException) {
            assertTrue(e.message!!.contains("com.other"))
        }
        val twoBases = signedApk("base2.apk", TestManifests.discordBase())
        try {
            PostPatch.apply(listOf(base, twoBases), copyPkg, null, { key("k") }, {})
            fail("two base APKs must be refused")
        } catch (e: ManifestRewriteException) {
            assertTrue(e.message!!.contains("base"))
        }
    }

    // ------------------------------------------------------------------ kept APKs

    @Test fun keptApksReplaceTheEarlierSet() {
        val dir = File(tmp.root, "kept-apks")
        assertTrue(KeptApks.list(dir).isEmpty())
        val out = File(tmp.root, "out").apply { mkdirs() }
        val split = File(out, "split_config.en-1-lspatched.apk").apply { writeText("s") }
        val base = File(out, "base-1-lspatched.apk").apply { writeText("b") }
        val kept = KeptApks.keep(listOf(split, base), dir, copyPkg)
        assertEquals(listOf("base-1-lspatched.apk", "split_config.en-1-lspatched.apk"), kept.map { it.name })
        assertFalse(base.exists())
        assertEquals(copyPkg, KeptApks.packageName(dir))
        val next = File(out, "base-2-lspatched.apk").apply { writeText("b2") }
        assertEquals(listOf("base-2-lspatched.apk"), KeptApks.keep(listOf(next), dir, "com.discord").map { it.name })
        assertFalse(File(dir, "base-1-lspatched.apk").exists())
        assertEquals("com.discord", KeptApks.packageName(dir))
        // A listed file that went missing means nothing usable is kept.
        File(dir, "base-2-lspatched.apk").delete()
        assertTrue(KeptApks.list(dir).isEmpty())
    }

    @Test fun manifestQueriesTheDefaultSeparatePackage() {
        // Package visibility (Android 11+): the manager only sees packages listed in <queries>.
        // The real module runs tests from android/manager, compile-check from android/manager/compile-check.
        val file = listOf("src/main/AndroidManifest.xml", "../src/main/AndroidManifest.xml")
            .map { File(it) }.firstOrNull { it.isFile }
        assertTrue("AndroidManifest.xml not found from ${File(".").absolutePath}", file != null)
        val manifest = file!!.readText()
        assertTrue(manifest.contains("<package android:name=\"${PatchChoices.DEFAULT_SEPARATE_PACKAGE}\" />"))
    }
}
