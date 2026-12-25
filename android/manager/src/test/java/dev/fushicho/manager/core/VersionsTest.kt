// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private fun build(version: String, id: String? = null) = LoaderBuild(version, id)

    @Test fun loaderUpdateStates() {
        assertEquals(LoaderUpdate.NOT_INSTALLED, Versions.loaderUpdate(null, build("0.1.0")))
        assertEquals(LoaderUpdate.UP_TO_DATE, Versions.loaderUpdate(build("0.1.0"), build("0.1.0")))
        assertEquals(LoaderUpdate.UPDATE_AVAILABLE, Versions.loaderUpdate(build("0.1.0"), build("0.2.0")))
        assertEquals(LoaderUpdate.INSTALLED_IS_NEWER, Versions.loaderUpdate(build("0.3.0"), build("0.2.0")))
        assertEquals(LoaderUpdate.UNKNOWN, Versions.loaderUpdate(build("weird"), build("0.2.0")))
        assertEquals(LoaderUpdate.UNKNOWN, Versions.loaderUpdate(build("0.1.0"), null))
    }

    /** Development builds all carry the same version, so only the loader's file tells them apart. */
    @Test fun anotherBuildOfTheSameVersionIsAnUpdate() {
        assertEquals(LoaderUpdate.OTHER_BUILD, Versions.loaderUpdate(build("0.1.0", "10-aa"), build("0.1.0", "12-bb")))
        assertEquals(LoaderUpdate.UP_TO_DATE, Versions.loaderUpdate(build("0.1.0", "10-aa"), build("0.1.0", "10-aa")))
        // Published builds also name the commit they were made from, which says nothing about their order.
        assertEquals(LoaderUpdate.OTHER_BUILD, Versions.loaderUpdate(build("0.1.0+e14ee25", "10-aa"), build("0.1.0+0a757ad", "12-bb")))
        assertEquals(LoaderUpdate.OTHER_BUILD, Versions.loaderUpdate(build("0.1.0", "10-aa"), build("0.1.0+0a757ad", "12-bb")))
        assertEquals(LoaderUpdate.UPDATE_AVAILABLE, Versions.loaderUpdate(build("0.1.0+e14ee25", "10-aa"), build("0.2.0+0a757ad", "12-bb")))
        // The same file is up to date even when Android can't read its version.
        assertEquals(LoaderUpdate.UP_TO_DATE, Versions.loaderUpdate(build("unknown", "10-aa"), build("0.1.0", "10-aa")))
        // A higher version decides before the file does; a file that can't be read says nothing.
        assertEquals(LoaderUpdate.INSTALLED_IS_NEWER, Versions.loaderUpdate(build("0.3.0", "10-aa"), build("0.2.0", "12-bb")))
        assertEquals(LoaderUpdate.UP_TO_DATE, Versions.loaderUpdate(build("0.1.0", null), build("0.1.0", "12-bb")))
        assertTrue(LoaderUpdate.OTHER_BUILD.offered && LoaderUpdate.UPDATE_AVAILABLE.offered)
        assertFalse(LoaderUpdate.UP_TO_DATE.offered || LoaderUpdate.INSTALLED_IS_NEWER.offered || LoaderUpdate.UNKNOWN.offered)
    }
}
