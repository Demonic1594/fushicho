// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import com.android.apksig.ApkSigner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.lsposed.patch.ApkPatcher
import org.lsposed.patch.KeystoreSpec
import org.lsposed.patch.PatchSpec
import org.lsposed.patch.util.Logger
import java.io.File
import kotlin.random.Random

/** Runs the real LSPatch on a small app: how big its output is decides how much storage [Storage] asks for. */
class PatchedSizeTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun storageEstimateFitsWhatIsReallyWritten() {
        val key = SigningKey.loadOrCreate(File(tmp.root, "signing.keystore"))
        fun app(name: String, manifest: ByteArray, withDex: Boolean): File {
            val entries = linkedMapOf("AndroidManifest.xml" to manifest)
            if (withDex) entries["classes.dex"] = "dex\n035\u0000".toByteArray() + ByteArray(200)
            entries["lib/arm64-v8a/lib$withDex.so"] = Random(7).nextBytes(6_000_000) // doesn't compress, like Discord's native code
            val unsigned = TestZips.write(File(tmp.root, "$name.unsigned"), entries)
            val signer = key.apkSigner()
            val out = File(tmp.root, name)
            ApkSigner.Builder(listOf(ApkSigner.SignerConfig.Builder("k", signer.privateKey, signer.certificates).build()))
                .setInputApk(unsigned).setOutputApk(out).setMinSdkVersion(28).build().sign()
            return out
        }
        val inputs = listOf(app("base.apk", TestManifests.discordBase(), true), app("split_config.arm64_v8a.apk", TestManifests.split(), false))
        val loader = TestZips.write(File(tmp.root, "loader.apk"),
            mapOf("AndroidManifest.xml" to TestManifests.build(TestManifests.el("manifest", "package" to Fushicho.LOADER_PACKAGE))))
        val quiet = object : Logger() {
            override fun d(msg: String) = Unit
            override fun i(msg: String) = Unit
            override fun e(msg: String) = Unit
        }
        val outputs = ApkPatcher(quiet, PatchSpec.builder().apks(inputs).outputDir(tmp.newFolder("out")).modules(listOf(loader))
            .sigBypassLevel(2).keystore(KeystoreSpec.of(key.keystore, key.password, key.alias, key.password)).forceOverwrite(true).build()).patch()
        assertEquals(2, outputs.size)
        val input = inputs.sumOf { it.length() }

        // LSPatch adds its own files and the loader (a few MB, part of the margin), nothing more.
        val added = 5_000_000
        fun written() = outputs.sumOf { it.length() }
        fun estimate(newPackage: String?, label: String?) = input + PostPatch.rewrittenBytes(newPackage, label, inputs[0].length(), input)
        fun check(what: String, newPackage: String?, label: String?) =
            assertTrue("$what: ${written()} bytes from $input", written() in estimate(newPackage, label) - added..estimate(newPackage, label) + added)

        check("patched", null, null)
        for ((i, o) in outputs.withIndex()) assertEquals(inputs[i].length(), ApkZip.originalSize(o))
        // The whole estimate: the output, its copy in the install session, and one copy of the original.
        assertTrue(Storage.requiredBytes(input, 0) - Storage.MARGIN_BYTES <= 2 * written() + input)

        PostPatch.apply(outputs, null, "My Discord", key::apkSigner, {})
        check("with an app name", null, "My Discord")
        PostPatch.apply(outputs, PatchChoices.DEFAULT_SEPARATE_PACKAGE, null, key::apkSigner, {})
        check("as a separate app", PatchChoices.DEFAULT_SEPARATE_PACKAGE, null)
        // Patching that one again still starts from the originals.
        assertEquals(input, outputs.sumOf(ApkZip::originalSize))
    }
}
