// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class RootCommandsTest {
    @Test
    fun findsSuInPathOrKnownDirs() {
        assertTrue(RootCommands.suPresent("/product/bin:/apex/bin:/system/bin") { it == "/system/bin/su" })
        assertTrue(RootCommands.suPresent(null) { it == "/debug_ramdisk/su" })
        assertTrue(RootCommands.suPresent("/my/bin/") { it == "/my/bin/su" })
        assertFalse(RootCommands.suPresent("/system/bin:relative") { it == "relative/su" })
        assertFalse(RootCommands.suPresent("/system/bin") { false })
    }

    @Test
    fun buildsInstallCommandsFromNumbersAndSafeNames() {
        assertEquals("pm install-create -r --user 0 -S 123", RootCommands.createSession(123, 0))
        assertEquals("pm install-write -S 50 77 fushicho_0.apk -", RootCommands.writeApk(77, RootCommands.splitName(0), 50))
        assertEquals("pm install-commit 77", RootCommands.commit(77))
        assertEquals("pm install-abandon 77", RootCommands.abandon(77))
        assertEquals("pm uninstall --user 10 com.discord", RootCommands.uninstall("com.discord", 10))
    }

    @Test
    fun refusesAnythingShellCouldInterpret() {
        for (bad in listOf("com.discord; reboot", "com.discord && id", "\$(id).x", "com.discord\nreboot", "com discord", "-x.y")) {
            assertFalse(bad, RootCommands.isSafePackage(bad))
            assertThrows(IllegalArgumentException::class.java) { RootCommands.uninstall(bad, 0) }
        }
        for (bad in listOf("a b.apk", "x;y", "-rf", "\$HOME", "a`b`")) {
            assertThrows(IllegalArgumentException::class.java) { RootCommands.writeApk(1, bad, 1) }
        }
        assertThrows(IllegalArgumentException::class.java) { RootCommands.createSession(0, 0) }
        assertThrows(IllegalArgumentException::class.java) { RootCommands.commit(0) }
        assertThrows(IllegalArgumentException::class.java) { RootCommands.uninstall("com.discord", -1) }
    }

    @Test
    fun readsSessionIdAndResults() {
        assertEquals(1234, RootCommands.sessionId("Success: created install session [1234]\n"))
        assertNull(RootCommands.sessionId("Error: java.lang.SecurityException"))
        assertNull(RootCommands.sessionId("created install session [0]"))
        assertTrue(RootCommands.succeeded(0, "Success\n"))
        assertTrue(RootCommands.succeeded(0, "Success: streamed 100 bytes\n"))
        assertFalse(RootCommands.succeeded(1, "Success\n"))
        assertFalse(RootCommands.succeeded(0, "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: x]"))
        assertFalse(RootCommands.succeeded(0, "NotSuccess"))
        assertEquals("INSTALL_FAILED_UPDATE_INCOMPATIBLE: x", RootCommands.failureReason("Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: x]"))
        assertEquals("Error: boom", RootCommands.failureReason("Error: boom"))
    }

    @Test
    fun userIdFromUid() {
        assertEquals(0, RootCommands.userIdOf(10234))
        assertEquals(10, RootCommands.userIdOf(1010234))
    }
}
