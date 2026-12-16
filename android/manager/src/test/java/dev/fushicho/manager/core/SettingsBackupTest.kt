// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsBackupTest {

    private fun invalid(text: String): String =
        try {
            SettingsBackup.parse(text)
            throw AssertionError("expected Invalid")
        } catch (e: SettingsBackup.Invalid) {
            e.message!!
        }

    @Test fun roundTripKeepsListedSettingsOnly() {
        val prefs = mapOf<String, Any?>(
            ManagerKeys.THEME to "dark",
            ManagerKeys.COLORS to "system",
            ManagerKeys.INSTALLER to "root",
            ManagerKeys.PLAY_PROTECT_DISMISSED to true,
            PatchChoiceKeys.SIG_BYPASS to false,
            PatchChoiceKeys.FILES_ACCESS to true,
            PatchChoiceKeys.APP_NAME to "Disco \"rd\"",
            PatchChoiceKeys.BESIDE_OFFICIAL to true,
            PatchChoiceKeys.SEPARATE_PACKAGE to "dev.fushicho.discord2",
            PatchChoiceKeys.KEEP_PATCHED_APKS to true,
            // Per-phone state: never exported.
            ManagerKeys.CHECKLIST_SEEN to true,
            ManagerKeys.ASKED_NOTIFICATIONS to true,
            ManagerKeys.NOTIFICATION_ASKS to 3,
            ManagerKeys.PLUGIN_TREE_PREFIX + "com.discord" to "content://tree/secret",
        )
        val text = SettingsBackup.export(prefs)
        assertTrue(text, text.contains("\"format\": \"fushicho-manager-settings\""))
        assertFalse(text.contains("content://"))
        assertFalse(text.contains(ManagerKeys.CHECKLIST_SEEN))
        assertFalse(text.contains(ManagerKeys.NOTIFICATION_ASKS))
        val back = SettingsBackup.parse(text)
        assertEquals(emptyList<String>(), back.skipped)
        val expected = prefs.filterKeys { it in SettingsBackup.KEYS }
        assertEquals(expected, back.values)
        assertEquals(SettingsBackup.KEYS.size, back.values.size)
    }

    @Test fun unsetAppNameMeansDiscordsOwnName() {
        val text = SettingsBackup.export(mapOf(ManagerKeys.THEME to "light"))
        assertTrue(text.contains("\"appName\": null"))
        val back = SettingsBackup.parse(text)
        assertTrue(back.values.containsKey(PatchChoiceKeys.APP_NAME))
        assertEquals(null, back.values[PatchChoiceKeys.APP_NAME])
        assertEquals("light", back.values[ManagerKeys.THEME])
    }

    @Test fun badValuesAndUnknownKeysAreSkippedAndNamed() {
        val text = """
            {"format": "fushicho-manager-settings", "version": 1, "settings": {
              "theme": "purple",
              "installer": "system",
              "sigBypass": "yes",
              "separatePackage": "com.discord",
              "appName": "   ",
              "pluginTree.com.discord": "content://x",
              "keepPatchedApks": false,
              "keepPatchedApks": true
            }}
        """.trimIndent()
        val r = SettingsBackup.parse(text)
        assertEquals(mapOf<String, Any?>(ManagerKeys.INSTALLER to "system", PatchChoiceKeys.KEEP_PATCHED_APKS to true), r.values)
        assertEquals(setOf("theme", "sigBypass", "separatePackage", "appName", "pluginTree.com.discord"), r.skipped.toSet())
    }

    @Test fun otherFilesAreRefused() {
        assertTrue(invalid("not json").contains("isn't"))
        assertTrue(invalid("{\"safeMode\": false}").contains("isn't"))
        assertTrue(invalid("{\"format\": \"other\", \"version\": 1, \"settings\": {}}").contains("isn't"))
        assertTrue(invalid("{\"format\": \"fushicho-manager-settings\", \"version\": 2, \"settings\": {}}").contains("newer"))
        assertTrue(invalid("{\"format\": \"fushicho-manager-settings\", \"settings\": {}}").contains("version"))
        assertTrue(invalid("{\"format\": \"fushicho-manager-settings\", \"version\": 1}").contains("no settings"))
        assertTrue(invalid("{\"format\": \"fushicho-manager-settings\", \"version\": 1, \"settings\": []}").contains("object"))
    }

    @Test fun escapesSurviveTheRoundTrip() {
        val name = "a\\b\tc\u0001"
        // A name the patch options screen would change is not exported.
        val text = SettingsBackup.export(mapOf(PatchChoiceKeys.APP_NAME to "Fushi \\ cho"))
        assertEquals("Fushi \\ cho", SettingsBackup.parse(text).values[PatchChoiceKeys.APP_NAME])
        assertFalse(SettingsBackup.export(mapOf(PatchChoiceKeys.APP_NAME to name)).contains("\\u0001"))
        assertEquals("fushicho-manager-settings-2026-12-16.json", SettingsBackup.fileName(2026, 12, 16))
        assertEquals("x\"y", ConfigJson.stringValue("\"x\\\"y\""))
    }
}
