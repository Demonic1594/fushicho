package dev.fushicho.loader

import dev.fushicho.loader.logic.ConfigModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConfigModelTest {
    @Test fun updatesAreOnUnlessSwitchedOff() {
        assertTrue(ConfigModel.isAutoUpdate(ConfigModel.defaults()))
        assertTrue(ConfigModel.isAutoUpdate(mapOf("updates" to "x")))
        assertTrue(ConfigModel.isAutoUpdate(mapOf("updates" to mapOf("auto" to 0))))
        assertFalse(ConfigModel.isAutoUpdate(mapOf("updates" to mapOf("auto" to false))))
    }

    @Test fun defaultsMatchTheContract() {
        val d = ConfigModel.defaults()
        assertEquals(
            mapOf(
                "safeMode" to false,
                "devCore" to false,
                "tweaks" to emptyMap<String, Any?>(),
                "plugins" to mapOf("disabled" to emptyList<Any?>(), "settings" to emptyMap<String, Any?>()),
            ),
            d,
        )
    }

    @Test fun validConfigIsUnchanged() {
        val input = mapOf(
            "safeMode" to true,
            "devCore" to false,
            "tweaks" to mapOf("noTrack" to false),
            "plugins" to mapOf("disabled" to listOf("a"), "settings" to mapOf("a" to mapOf("x" to 1))),
        )
        val r = ConfigModel.normalize(input)
        assertFalse(r.changed)
        assertEquals(input, r.config)
    }

    @Test fun unknownKeysAreKept() {
        val r = ConfigModel.normalize(mapOf("future" to mapOf("x" to 1), "plugins" to mapOf("extra" to "y")))
        assertEquals(mapOf("x" to 1), r.config["future"])
        assertEquals("y", (r.config["plugins"] as Map<*, *>)["extra"])
        assertTrue(r.changed) // defaults were added
    }

    @Test fun wrongTypesAreFixed() {
        val r = ConfigModel.normalize(
            mapOf(
                "safeMode" to "yes",
                "devCore" to 1,
                "tweaks" to mapOf("a" to true, "b" to "no", "c" to null),
                "plugins" to mapOf("disabled" to listOf("x", 3, "x", null, "y"), "settings" to listOf(1)),
            ),
        )
        assertTrue(r.changed)
        assertEquals(false, r.config["safeMode"])
        assertEquals(false, r.config["devCore"])
        assertEquals(mapOf("a" to true), r.config["tweaks"])
        val plugins = r.config["plugins"] as Map<*, *>
        assertEquals(listOf("x", "y"), plugins["disabled"])
        assertEquals(emptyMap<String, Any?>(), plugins["settings"])
    }

    @Test fun nonObjectSectionsAreReplaced() {
        val r = ConfigModel.normalize(mapOf("tweaks" to listOf(1), "plugins" to "nope"))
        assertEquals(emptyMap<String, Any?>(), r.config["tweaks"])
        assertEquals(mapOf("disabled" to emptyList<Any?>(), "settings" to emptyMap<String, Any?>()), r.config["plugins"])
    }

    @Test fun normalizeDoesNotModifyItsInput() {
        val settings = mutableMapOf<String, Any?>("k" to 1)
        val input = mutableMapOf<String, Any?>("plugins" to mutableMapOf("settings" to settings))
        val r = ConfigModel.normalize(input)
        @Suppress("UNCHECKED_CAST")
        ((r.config["plugins"] as MutableMap<String, Any?>)["settings"] as MutableMap<String, Any?>)["k"] = 2
        assertEquals(1, settings["k"])
        assertEquals(setOf("plugins"), input.keys)
    }

    @Test fun tweakLookupFallsBackToDefault() {
        val config = ConfigModel.normalize(mapOf("tweaks" to mapOf("a" to false, "b" to true))).config
        assertFalse(ConfigModel.isTweakEnabled(config, "a", default = true))
        assertTrue(ConfigModel.isTweakEnabled(config, "b", default = false))
        assertTrue(ConfigModel.isTweakEnabled(config, "missing", default = true))
        assertFalse(ConfigModel.isTweakEnabled(config, "missing", default = false))
        assertTrue(ConfigModel.isTweakEnabled(mapOf("tweaks" to mapOf("a" to "x")), "a", default = true))
        assertTrue(ConfigModel.isTweakEnabled(emptyMap(), "a", default = true))
    }

    @Test fun safeModeAndDevCoreNeedRealBooleans() {
        assertTrue(ConfigModel.isSafeMode(mapOf("safeMode" to true)))
        assertFalse(ConfigModel.isSafeMode(mapOf("safeMode" to "true")))
        assertFalse(ConfigModel.isDevCore(emptyMap()))
    }
}
