// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PatchChoicesTest {
    @Test
    fun acceptsUsualPackageNames() {
        assertNull(PatchChoices.packageProblem("dev.fushicho.discord"))
        assertNull(PatchChoices.packageProblem("com.example.my_discord2"))
    }

    @Test
    fun rejectsBadOrReservedPackageNames() {
        for (bad in listOf("discord", "com..discord", "com.1discord", "com.dis-cord", "com.discord",
                "com.discord.beta", "dev.fushicho.loader", "dev.fushicho.manager", "")) {
            assertNotNull(bad, PatchChoices.packageProblem(bad))
        }
    }

    @Test
    fun cleansAppNames() {
        assertNull(PatchChoices.cleanAppName(null))
        assertNull(PatchChoices.cleanAppName("   "))
        assertEquals("Fushicho Discord", PatchChoices.cleanAppName("  Fushicho   Discord "))
        assertEquals(PatchChoices.MAX_APP_NAME, PatchChoices.cleanAppName("x".repeat(80))!!.length)
    }
}
