// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VersionsTest {
    private fun v(s: String) = Version.parse(s)!!

    @Test fun parsing() {
        assertEquals(listOf(0, 1, 0), v("0.1.0").parts)
        assertEquals(listOf(1, 2), v("v1.2").parts)
        assertEquals("beta.2", v("1.0.0-beta.2").preRelease)
        assertEquals(listOf(1, 0, 0), v("1.0.0+abc").parts)
        assertEquals(listOf(270, 15), v(" 270.15 ").parts)
        for (bad in listOf(null, "", " ", "dev", "1..2", "1.2.", "-1", "1.2.3.4.5", "1.a", "99999999999")) {
            assertNull("'$bad'", Version.parse(bad))
        }
    }

    @Test fun ordering() {
        assertTrue(v("0.1.0") < v("0.2.0"))
        assertTrue(v("0.10.0") > v("0.9.9"))
        assertEquals(0, v("1.0").compareTo(v("1.0.0")))
        assertTrue(v("1.0.0-alpha") < v("1.0.0"))
        assertTrue(v("1.0.0-alpha") < v("1.0.0-alpha.1"))
        assertTrue(v("1.0.0-alpha.2") < v("1.0.0-alpha.10"))
        assertTrue(v("1.0.0-1") < v("1.0.0-alpha"))
        assertTrue(v("1.0.0-beta") > v("1.0.0-alpha.9"))
    }

    @Test fun loaderUpdateStates() {
        assertEquals(LoaderUpdate.NOT_INSTALLED, Versions.loaderUpdate(null, "0.1.0"))
        assertEquals(LoaderUpdate.UP_TO_DATE, Versions.loaderUpdate("0.1.0", "0.1.0"))
        assertEquals(LoaderUpdate.UPDATE_AVAILABLE, Versions.loaderUpdate("0.1.0", "0.2.0"))
        assertEquals(LoaderUpdate.INSTALLED_IS_NEWER, Versions.loaderUpdate("0.3.0", "0.2.0"))
        assertEquals(LoaderUpdate.UNKNOWN, Versions.loaderUpdate("weird", "0.2.0"))
        assertEquals(LoaderUpdate.UNKNOWN, Versions.loaderUpdate("0.1.0", null))
    }
}
