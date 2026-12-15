// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsAndPermissionsTest {
    @Test
    fun themeChoiceFromStoredKey() {
        assertEquals(ThemeChoice.SYSTEM, ThemeChoice.fromKey(null))
        assertEquals(ThemeChoice.SYSTEM, ThemeChoice.fromKey("purple"))
        assertEquals(ThemeChoice.DARK, ThemeChoice.fromKey("dark"))
        for (c in ThemeChoice.entries) assertEquals(c, ThemeChoice.fromKey(c.key))
    }

    @Test
    fun systemThemeFollowsDayNightFromAndroid10() {
        assertEquals(BaseTheme.LIGHT, Themes.base(ThemeChoice.SYSTEM, 28))
        assertEquals(BaseTheme.DAY_NIGHT, Themes.base(ThemeChoice.SYSTEM, 29))
        assertEquals(BaseTheme.DARK, Themes.base(ThemeChoice.DARK, 28))
        assertEquals(BaseTheme.LIGHT, Themes.base(ThemeChoice.LIGHT, 35))
        assertTrue(Themes.isDark(BaseTheme.DAY_NIGHT, systemNight = true))
        assertFalse(Themes.isDark(BaseTheme.LIGHT, systemNight = true))
        assertTrue(Themes.isDark(BaseTheme.DARK, systemNight = false))
    }

    @Test
    fun dynamicColorsFromAndroid12() {
        assertFalse(Themes.dynamicColors(30))
        assertTrue(Themes.dynamicColors(31))
    }

    @Test
    fun rootInstallerOnlyWhileSuIsThere() {
        assertEquals(InstallerChoice.SYSTEM, InstallerChoice.fromKey(null))
        assertEquals(InstallerChoice.ROOT, InstallerChoice.effective(InstallerChoice.ROOT, suAvailable = true))
        assertEquals(InstallerChoice.SYSTEM, InstallerChoice.effective(InstallerChoice.ROOT, suAvailable = false))
        assertEquals(InstallerChoice.SYSTEM, InstallerChoice.effective(InstallerChoice.SYSTEM, suAvailable = true))
    }

    private fun facts(
        sdk: Int = 34, canInstall: Boolean = false, notif: Boolean = false, asks: Int = 0, rationale: Boolean = false,
        battery: Boolean = false, installer: InstallerChoice = InstallerChoice.SYSTEM,
    ) = PermissionFacts(sdk, canInstall, notif, asks, rationale, battery, installer)

    @Test
    fun installAppsIsRequiredUnlessRootInstalls() {
        val rows = PermissionChecklist.rows(facts())
        val install = rows.first { it.id == PermissionId.INSTALL_APPS }
        assertEquals(PermissionNeed.REQUIRED, install.need)
        assertEquals(PermissionAction.OPEN_SETTINGS, install.action)
        assertTrue(PermissionChecklist.requiredMissing(rows))

        val root = PermissionChecklist.rows(facts(installer = InstallerChoice.ROOT))
        assertEquals(PermissionNeed.OPTIONAL, root.first { it.id == PermissionId.INSTALL_APPS }.need)
        assertFalse(PermissionChecklist.requiredMissing(root))
        assertFalse(PermissionChecklist.requiredMissing(PermissionChecklist.rows(facts(canInstall = true))))
    }

    @Test
    fun notificationsOnlyFromAndroid13() {
        val old = PermissionChecklist.rows(facts(sdk = 32)).first { it.id == PermissionId.NOTIFICATIONS }
        assertEquals(PermissionState.NOT_NEEDED, old.state)
        assertEquals(PermissionAction.NONE, old.action)
        val granted = PermissionChecklist.rows(facts(notif = true)).first { it.id == PermissionId.NOTIFICATIONS }
        assertEquals(PermissionState.GRANTED, granted.state)
    }

    @Test
    fun notificationsAskTwiceThenOpenSettings() {
        assertEquals(PermissionAction.ASK, PermissionChecklist.notificationAction(0, false))
        assertEquals(PermissionAction.ASK, PermissionChecklist.notificationAction(1, false))
        assertEquals(PermissionAction.ASK, PermissionChecklist.notificationAction(2, true))
        assertEquals(PermissionAction.OPEN_SETTINGS, PermissionChecklist.notificationAction(2, false))
        assertEquals(PermissionAction.OPEN_SETTINGS, PermissionChecklist.notificationAction(5, false))
    }

    @Test
    fun batteryIsOptionalAndOpensSettings() {
        val row = PermissionChecklist.rows(facts()).first { it.id == PermissionId.BATTERY }
        assertEquals(PermissionNeed.OPTIONAL, row.need)
        assertEquals(PermissionAction.OPEN_SETTINGS, row.action)
        assertEquals(PermissionAction.NONE, PermissionChecklist.rows(facts(battery = true)).first { it.id == PermissionId.BATTERY }.action)
    }

    @Test
    fun checklistOpensByItselfOnce() {
        assertTrue(PermissionChecklist.showAtStart(seen = false))
        assertFalse(PermissionChecklist.showAtStart(seen = true))
    }
}
