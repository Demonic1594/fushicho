// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import dev.fushicho.manager.core.TestManifests.all
import dev.fushicho.manager.core.TestManifests.attr
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ManifestRewriteTest {
    private val new = "dev.fushicho.discord"

    @Test fun attributeIdsAreTheFrameworkOnes() {
        // Inlined from android.R.attr at compile time; a wrong value would make Android ignore added attributes.
        assertEquals(0x01010003, ManifestRewriter.ATTR_NAME)
        assertEquals(0x01010001, ManifestRewriter.ATTR_LABEL)
        assertEquals(0x01010024, ManifestRewriter.ATTR_VALUE)
    }

    @Test fun renameRules() {
        assertEquals("dev.x", PackageRename.owned("com.discord", "com.discord", "dev.x"))
        assertEquals("dev.x.fileprovider", PackageRename.owned("com.discord.fileprovider", "com.discord", "dev.x"))
        assertNull(PackageRename.owned("com.discordapp.thing", "com.discord", "dev.x"))
        assertNull(PackageRename.owned("com.google.android.c2dm.permission.SEND", "com.discord", "dev.x"))
        assertEquals("dev.x.a;other;dev.x.b", PackageRename.authorities("com.discord.a;other;com.discord.b", "com.discord", "dev.x"))
        assertEquals("com.discord.Foo", PackageRename.className(".Foo", "com.discord"))
        assertEquals("com.discord.Foo", PackageRename.className("Foo", "com.discord"))
        assertEquals("androidx.Foo", PackageRename.className("androidx.Foo", "com.discord"))
        assertEquals("", PackageRename.className("", "com.discord"))
    }

    @Test fun renamesThePackageAndEverythingInItsNamespace() {
        val result = ManifestRewriter.rewrite(TestManifests.discordBase(), ManifestEdit(newPackage = new))
        assertTrue(result.changed)
        assertTrue(result.isBase)
        assertEquals("com.discord", result.oldPackage)
        val root = TestManifests.read(result.bytes)
        assertEquals(new, root.attr("package"))
        assertEquals(new, ManifestRewriter.packageOf(result.bytes))

        val app = root.all("application").single()
        assertEquals("com.discord.DiscordApplication", app.attr("name"))
        assertEquals("org.lsposed.lspatch.metaloader.LSPAppComponentFactoryStub", app.attr("appComponentFactory"))
        val activities = root.all("activity")
        assertEquals("com.discord.main.MainActivity", activities[0].attr("name"))
        assertEquals(new, activities[0].attr("taskAffinity"))
        assertEquals("com.discord.ShareActivity", activities[1].attr("name"))
        val alias = root.all("activity-alias").single()
        assertEquals("com.discord.MainAlias", alias.attr("name"))
        assertEquals("com.discord.main.MainActivity", alias.attr("targetActivity"))

        val service = root.all("service").single()
        assertEquals("com.discord.push.PushService", service.attr("name"))
        assertEquals(":push", service.attr("process"))
        assertEquals("$new.permission.PUSH", service.attr("permission"))
        assertEquals("com.google.android.c2dm.permission.SEND", root.all("receiver").single().attr("permission"))

        val authorities = root.all("provider").map { it.attr("authorities") }
        assertEquals(listOf("$new.fileprovider", "$new.androidx-startup;other.authority", "$new.lspatch.documents"), authorities)
        assertEquals("android.permission.MANAGE_DOCUMENTS", root.all("provider")[2].attr("permission"))

        val uses = root.all("uses-permission").map { it.attr("name") }
        assertEquals(listOf("android.permission.INTERNET", "$new.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
            "com.google.android.c2dm.permission.RECEIVE"), uses)
        val declared = root.all("permission").single()
        assertEquals("$new.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION", declared.attr("name"))
        assertEquals("$new.group", declared.attr("permissionGroup"))

        val meta = root.all("meta-data").associate { it.attr("name") to it.attr("value") }
        assertEquals("com.discord", meta[ManifestRewriter.ORIGINAL_PACKAGE_META])
        assertEquals("e30=", meta["lspatch"])
        val added = root.all("meta-data").first { it.attr("name") == ManifestRewriter.ORIGINAL_PACKAGE_META }
        assertEquals(listOf(0x01010003, 0x01010024), added.attrs.map { it.resourceId })
        // Labels are untouched without a new name.
        assertEquals("Discord", activities[0].attr("label"))
    }

    @Test fun rewritingTwiceGivesTheSameManifest() {
        val once = ManifestRewriter.rewrite(TestManifests.discordBase(), ManifestEdit(newPackage = new, label = "Fushicho"))
        // Re-patching a separate copy starts again from Discord's original, but a manifest that was
        // already renamed must not get a second meta-data entry either.
        val again = ManifestRewriter.rewrite(once.bytes, ManifestEdit(newPackage = new, label = "Fushicho"))
        assertFalse(again.changed)
        val root = TestManifests.read(once.bytes)
        assertEquals(1, root.all("meta-data").count { it.attr("name") == ManifestRewriter.ORIGINAL_PACKAGE_META })
    }

    @Test fun splitsGetTheNewPackageButNoMetaData() {
        val result = ManifestRewriter.rewrite(TestManifests.split(), ManifestEdit(newPackage = new, label = "Ignored"))
        assertTrue(result.changed)
        assertFalse(result.isBase)
        val root = TestManifests.read(result.bytes)
        assertEquals(new, root.attr("package"))
        assertEquals("config.arm64_v8a", root.attr("split"))
        assertTrue(root.all("meta-data").isEmpty())
        assertNull(root.all("application").single().attr("label"))
    }

    @Test fun appNameSetsTheApplicationAndLauncherLabelsOnly() {
        val result = ManifestRewriter.rewrite(TestManifests.discordBase(), ManifestEdit(label = "Fushicho Discord"))
        assertTrue(result.changed)
        val root = TestManifests.read(result.bytes)
        assertEquals("com.discord", root.attr("package"))
        assertEquals("Fushicho Discord", root.all("application").single().attr("label"))
        val activities = root.all("activity")
        assertEquals("Fushicho Discord", activities[0].attr("label"))
        assertEquals("Share to Discord", activities[1].attr("label"))
        assertEquals("Fushicho Discord", root.all("activity-alias").single().attr("label"))
        // Without a rename nothing else moves.
        assertEquals(".DiscordApplication", root.all("application").single().attr("name"))
        assertEquals("com.discord.fileprovider", root.all("provider")[0].attr("authorities"))
    }

    @Test fun nothingToDoKeepsTheBytes() {
        val input = TestManifests.discordBase()
        val result = ManifestRewriter.rewrite(input, ManifestEdit(newPackage = "com.discord"))
        assertFalse(result.changed)
        assertArrayEquals(input, result.bytes)
        assertFalse(ManifestRewriter.rewrite(input, ManifestEdit()).changed)
    }

    @Test fun refusesSharedUserIdAndGarbage() {
        val shared = TestManifests.build(TestManifests.el("manifest", "package" to "com.discord", "sharedUserId" to "com.discord.shared") {
            c(TestManifests.el("application"))
        })
        try {
            ManifestRewriter.rewrite(shared, ManifestEdit(newPackage = new))
            fail("sharedUserId must be refused")
        } catch (e: ManifestRewriteException) {
            assertTrue(e.message!!.contains("sharedUserId"))
        }
        try {
            ManifestRewriter.rewrite("not a manifest".toByteArray(), ManifestEdit(newPackage = new))
            fail("garbage must be refused")
        } catch (e: ManifestRewriteException) {
            // expected
        }
        assertNull(ManifestRewriter.packageOf(ByteArray(3)))
    }
}
