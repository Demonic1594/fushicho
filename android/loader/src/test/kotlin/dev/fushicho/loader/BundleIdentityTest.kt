package dev.fushicho.loader

import dev.fushicho.loader.logic.BundleIdentity
import dev.fushicho.loader.logic.BundleIdentity.Bundle
import dev.fushicho.loader.logic.JsonValues
import dev.fushicho.loader.logic.PayloadBuilder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BundleIdentityTest {
    private val ota = "/data/user/0/com.discord/files/ota/index.android.bundle"

    @Test fun keysPreferTheCommitThenTheFileThenTheAsset() {
        assertEquals("ota:abc123", BundleIdentity.key(Bundle("file", ota, 10, 20, "abc123")))
        assertEquals("file:41234567:1765000000000", BundleIdentity.key(Bundle("file", ota, 41234567, 1765000000000, null)))
        assertEquals("apk:index.android.bundle", BundleIdentity.key(Bundle("assets", "assets://index.android.bundle", null, null, null)))
        assertNull(BundleIdentity.key(Bundle("file", ota, null, null, null)))
        assertNull(BundleIdentity.key(Bundle("other", ota, 1, 2, null)))
    }

    @Test fun anOtaUpdateChangesTheKeyEvenWithTheSameDiscordVersion() {
        val before = BundleIdentity.key(Bundle("file", ota, 41234567, 1765000000000, null))
        val after = BundleIdentity.key(Bundle("file", ota, 41234999, 1766000000000, null))
        assertTrue(before != after)
        // Same size, newer file: still another key.
        assertTrue(before != BundleIdentity.key(Bundle("file", ota, 41234567, 1766000000000, null)))
    }

    @Test fun commitsAreKeptPlain() {
        assertEquals("a1b2-c3_d.4", BundleIdentity.cleanCommit(" a1b2-c3_d.4 "))
        assertNull(BundleIdentity.cleanCommit(""))
        assertNull(BundleIdentity.cleanCommit("a b"))
        assertNull(BundleIdentity.cleanCommit("x\"y"))
        assertNull(BundleIdentity.cleanCommit("ä"))
        assertNull(BundleIdentity.cleanCommit("x".repeat(81)))
        // A commit that isn't plain is ignored, so the file identifies the bundle.
        assertEquals("file:1:2", BundleIdentity.key(Bundle("file", ota, 1, 2, "bad commit")))
    }

    @Test fun payloadAndLogLine() {
        val b = Bundle("file", ota, 41234567, 1765000000000, null)
        assertEquals(
            mapOf("key" to "file:41234567:1765000000000", "source" to "file", "path" to ota, "size" to 41234567L, "modified" to 1765000000000L, "commit" to null),
            BundleIdentity.payload(b),
        )
        assertEquals(
            "bundle: file $ota, 41234567 bytes, modified 1765000000000, OTA commit unknown (no updater); key file:41234567:1765000000000",
            BundleIdentity.logLine(b, "no updater"),
        )
        assertEquals(
            "bundle: assets assets://index.android.bundle, OTA commit c0ffee; key ota:c0ffee",
            BundleIdentity.logLine(Bundle("assets", "assets://index.android.bundle", null, null, "c0ffee"), null),
        )
        assertTrue(BundleIdentity.logLine(Bundle("file", ota, null, null, null), null).endsWith("key none (the cache keys on Discord's version only)"))
    }

    @Test fun theBundleReachesNativeJs() {
        val js = PayloadBuilder.build(
            "0.1.0", 1, emptyMap(), "357.17 - Stable", 357017L,
            bundle = BundleIdentity.payload(Bundle("file", ota, 5, 6, null)),
            homePath = "/h", pluginsPath = "/h/plugins", safeModeReason = null,
        )
        val literal = js.removePrefix("globalThis.__fushicho_native = JSON.parse(").removeSuffix(");\n")
        val parsed = JsonValues.parseObject(JsonValues.parseObject("{\"s\":$literal}")["s"] as String)
        val bundle = (parsed["discord"] as Map<*, *>)["bundle"] as Map<*, *>
        assertEquals("file:5:6", bundle["key"])
        assertEquals(ota, bundle["path"])
    }
}
