// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ApkSetTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun probeOf(vararg readable: String) = object : FileProbe {
        override fun isReadableFile(file: File) = file.path in readable
    }

    @Test fun installedWithSplitsKeepsNamesAndNeedsNoStaging() {
        val base = "/data/app/~~x/com.discord-1/base.apk"
        val s1 = "/data/app/~~x/com.discord-1/split_config.arm64_v8a.apk"
        val s2 = "/data/app/~~x/com.discord-1/split_config.xxhdpi.apk"
        val r = ApkSets.fromInstalled(base, arrayOf(s1, s2), probeOf(base, s1, s2))
        val set = (r as Planned.Ok).value
        assertEquals(File(base), set.base.source)
        assertEquals(listOf("split_config.arm64_v8a.apk", "split_config.xxhdpi.apk"), set.splits.map { it.stagedName })
        assertTrue(set.apks.none { it.needsStaging })
    }

    @Test fun installedMonolithicApk() {
        val base = "/data/app/com.discord-1/base.apk"
        val set = (ApkSets.fromInstalled(base, null, probeOf(base)) as Planned.Ok).value
        assertEquals(1, set.apks.size)
        assertTrue(set.splits.isEmpty())
    }

    @Test fun installedBaseNotNamedBaseNeedsStaging() {
        val base = "/system/app/Discord/Discord.apk"
        val set = (ApkSets.fromInstalled(base, emptyArray(), probeOf(base)) as Planned.Ok).value
        assertTrue(set.base.needsStaging)
        assertEquals("base.apk", set.base.stagedName)
    }

    @Test fun installedSplitMissingIsAnError() {
        val base = "/a/base.apk"
        val r = ApkSets.fromInstalled(base, arrayOf("/a/split_config.en.apk", "/a/split_config.arm64_v8a.apk"), probeOf(base, "/a/split_config.en.apk"))
        val msg = (r as Planned.Error).message
        assertTrue(msg, "split_config.arm64_v8a.apk" in msg)
        assertFalse(msg, "split_config.en.apk," in msg)
    }

    @Test fun installedBaseUnreadableOrUnknown() {
        assertTrue(ApkSets.fromInstalled(null, null, probeOf()) is Planned.Error)
        assertTrue(ApkSets.fromInstalled("", null, probeOf()) is Planned.Error)
        assertTrue(ApkSets.fromInstalled("/a/base.apk", null, probeOf()) is Planned.Error)
    }

    @Test fun installedSplitWithoutPrefixIsRenamedForLSPatch() {
        val base = "/a/base.apk"
        val odd = "/a/config.arm64_v8a.apk"
        val set = (ApkSets.fromInstalled(base, arrayOf(odd), probeOf(base, odd)) as Planned.Ok).value
        assertEquals("split_config.arm64_v8a.apk", set.splits.single().stagedName)
        assertTrue(set.splits.single().needsStaging)
    }

    @Test fun pickedSingleFileIsTheBaseEvenWithoutDex() {
        val f = File("Discord_270.15.apk")
        val set = (ApkSets.fromPicked(listOf(f)) { false } as Planned.Ok).value
        assertEquals(f, set.base.source)
        assertEquals("base.apk", set.base.stagedName)
    }

    @Test fun pickedBaseFoundByNameOrByDex() {
        val byName = listOf(File("split_config.en.apk"), File("BASE.apk"), File("config.xxhdpi.apk"))
        val s1 = (ApkSets.fromPicked(byName) { true } as Planned.Ok).value
        assertEquals("BASE.apk", s1.base.source.name)
        assertEquals(setOf("split_config.en.apk", "split_config.xxhdpi.apk"), s1.splits.map { it.stagedName }.toSet())

        val byDex = listOf(File("com.discord.apk"), File("config.arm64_v8a.apk"))
        val s2 = (ApkSets.fromPicked(byDex) { it.name == "com.discord.apk" } as Planned.Ok).value
        assertEquals("com.discord.apk", s2.base.source.name)
    }

    @Test fun pickedAmbiguousOrMissingBase() {
        val two = listOf(File("a.apk"), File("b.apk"))
        assertTrue((ApkSets.fromPicked(two) { true } as Planned.Error).message.contains("base.apk"))
        assertTrue((ApkSets.fromPicked(two) { false } as Planned.Error).message.contains("base APK"))
        val dupBase = listOf(File("x/base.apk"), File("y/base.apk"))
        assertTrue(ApkSets.fromPicked(dupBase) { true } is Planned.Error)
        assertTrue(ApkSets.fromPicked(emptyList()) { true } is Planned.Error)
    }

    @Test fun pickedSplitNamesAreUniqueAndSafe() {
        val files = listOf(File("base.apk"), File("d1/split_config.en.apk"), File("d2/split_config.en.apk"), File("we ird:name"))
        val set = (ApkSets.fromPicked(files) { it.name == "base.apk" } as Planned.Ok).value
        val names = set.splits.map { it.stagedName }
        assertEquals(listOf("split_config.en.apk", "split_config.en_2.apk", "split_we_ird_name.apk"), names)
    }

    @Test fun sanitizeDropsDirectoriesAndDots() {
        assertEquals("evil.apk", FileNames.sanitize("../../evil.apk"))
        assertEquals("evil.apk", FileNames.sanitize("..\\..\\evil.apk"))
        assertEquals("file", FileNames.sanitize(".."))
        assertEquals("file", FileNames.sanitize(""))
        assertEquals("a_b.apk", FileNames.sanitize("a b.apk"))
        assertEquals(120, FileNames.sanitize("x".repeat(500)).length)
    }

    /** What Play's Discord base says about its splits, as Android reads it at install time. */
    @Test fun missingSplitsAreFoundBeforePatching() {
        fun apk(name: String, vararg attrs: Pair<String, Any>) = TestZips.write(File(tmp.root, name),
            mapOf("AndroidManifest.xml" to TestManifests.build(TestManifests.el("manifest", "package" to "com.discord", *attrs))))
        val base = apk("base.apk", "isSplitRequired" to true, "requiredSplitTypes" to "base__abi,base__density")
        val abi = apk("split_config.arm64_v8a.apk", "split" to "config.arm64_v8a", "splitTypes" to "base__abi")
        val density = apk("split_config.xxhdpi.apk", "split" to "config.xxhdpi", "splitTypes" to "base__density")
        val language = apk("split_config.en.apk", "split" to "config.en")

        assertTrue("split APKs are missing" in RequiredSplits.problem(base, emptyList(), 28)!!)
        assertNull(RequiredSplits.problem(base, listOf(abi, density, language), 36))
        val noDensity = RequiredSplits.problem(base, listOf(abi, language), 33)!!
        assertTrue(noDensity, "base__density" in noDensity && "base__abi" !in noDensity)
        // Android 12 and older only want at least one split.
        assertNull(RequiredSplits.problem(base, listOf(language), 32))
        // A single APK that needs no splits, and files whose manifest can't be read here: left to Android.
        assertNull(RequiredSplits.problem(apk("universal.apk"), emptyList(), 36))
        assertNull(RequiredSplits.problem(TestZips.apk(File(tmp.root, "odd.apk")), emptyList(), 36))
        assertNull(RequiredSplits.problem(base, listOf(abi, TestZips.apk(File(tmp.root, "odd_split.apk"))), 36))
    }
}
