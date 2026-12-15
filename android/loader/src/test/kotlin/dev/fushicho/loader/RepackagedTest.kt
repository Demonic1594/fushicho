package dev.fushicho.loader

import dev.fushicho.loader.logic.Repackaged
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RepackagedTest {
    private val targets = setOf("com.discord", "com.discord.beta", "com.discord.alpha")
    private val copy = "dev.fushicho.discord"

    @Test fun discordPackagesAlwaysInject() {
        for (pkg in targets) assertTrue(Repackaged.shouldInject(pkg, targets, null, null))
        assertTrue(Repackaged.shouldInject("com.discord", targets, "/data/user/0/com.discord", "/data/app/~~x/dev.fushicho.loader-1/base.apk"))
    }

    @Test fun separateCopyInjectsOnlyWhenEmbedded() {
        val embedded = "/data/user/0/$copy/cache/lspatch/dev.fushicho.loader/1234.apk"
        assertTrue(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", embedded))
        assertTrue(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy/", embedded))
        // The same folder under another name, or a missing dataDir.
        assertTrue(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", "/data/data/$copy/cache/lspatch/m/1.apk"))
        assertTrue(Repackaged.shouldInject(copy, targets, null, "/data/user/10/$copy/cache/lspatch/m/1.apk"))
        assertTrue(Repackaged.shouldInject(copy, targets, null, "/data/user_de/0/$copy/cache/m.apk"))

        // An ordinary Xposed module install (LSPosed) only ever targets Discord.
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", "/data/app/~~a/dev.fushicho.loader-1/base.apk"))
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", null))
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", ""))
        // Another app's folder, a prefix of the name, or a path that climbs out.
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", "/data/user/0/other.app/cache/m.apk"))
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", "/data/user/0/${copy}2/cache/m.apk"))
        assertFalse(Repackaged.shouldInject(copy, targets, "/data/user/0/$copy", "/data/user/0/$copy/../other/m.apk"))
        assertFalse(Repackaged.shouldInject("dev.fushicho", targets, null, "/data/user/0/dev.fushicho.discord/m.apk"))
        // Not a package name at all.
        assertFalse(Repackaged.shouldInject("nodots", targets, "/data/user/0/nodots", "/data/user/0/nodots/m.apk"))
        assertFalse(Repackaged.shouldInject("a.b/c", targets, null, "/data/user/0/a.b/c/m.apk"))
    }

    @Test fun identifierLookups() {
        assertEquals("com.discord", Repackaged.identifierPackage(copy, copy, "com.discord"))
        assertNull(Repackaged.identifierPackage("android", copy, "com.discord"))
        assertNull(Repackaged.identifierPackage(null, copy, "com.discord"))
        assertNull(Repackaged.identifierPackage(copy, copy, null))
        assertNull(Repackaged.identifierPackage("com.discord", "com.discord", "com.discord"))

        assertEquals("com.discord:drawable/icon", Repackaged.qualifiedName("$copy:drawable/icon", copy, "com.discord"))
        assertNull(Repackaged.qualifiedName("android:drawable/icon", copy, "com.discord"))
        assertNull(Repackaged.qualifiedName("icon", copy, "com.discord"))
        assertNull(Repackaged.qualifiedName("${copy}x:drawable/icon", copy, "com.discord"))
        assertNull(Repackaged.qualifiedName("$copy:drawable/icon", copy, null))
    }

    @Test fun authorities() {
        assertEquals("$copy.fileprovider", Repackaged.authority("com.discord.fileprovider", copy, targets))
        assertEquals(copy, Repackaged.authority("com.discord", copy, targets))
        assertEquals("$copy.x", Repackaged.authority("com.discord.beta.x", copy, targets))
        assertNull(Repackaged.authority("com.discordapp.x", copy, targets))
        assertNull(Repackaged.authority("androidx.startup", copy, targets))
        assertNull(Repackaged.authority(null, copy, targets))
        // Discord itself is never touched.
        assertNull(Repackaged.authority("com.discord.fileprovider", "com.discord", targets))
        assertTrue(Repackaged.isRepackaged(copy, targets))
        assertFalse(Repackaged.isRepackaged("com.discord.beta", targets))
    }
}
