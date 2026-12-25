package dev.fushicho.loader

import dev.fushicho.loader.logic.LaunchClientPrefs
import dev.fushicho.loader.logic.LogSink
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakRunner
import dev.fushicho.loader.tweaks.NativeTweaks
import dev.fushicho.loader.tweaks.PinReactNative
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class PinReactNativeTest {
    @get:Rule val tmp = TemporaryFolder()

    private val head = "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n"
    private fun doc(vararg entries: String) = head + "<map>\n" + entries.joinToString("") { "    $it\n" } + "</map>\n"
    private val pinnedEntry = "<string name=\"launch_client\">legacy</string>"

    // --- LaunchClientPrefs (pure) ---

    @Test fun phoenixIsSwitchedBackAndTheMarkerRemovedOtherEntriesUntouched() {
        val text = doc(
            "<int name=\"unhealthy_phoenix_launches\" value=\"2\" />",
            "<string name=\"launch_client\">phoenix</string>",
            "<string name=\"last_launch_client\">phoenix</string>",
            "<boolean name=\"other\" value=\"true\" />",
        )
        val plan = LaunchClientPrefs.plan(text)
        assertEquals("launch_client=phoenix, unhealthy_phoenix_launches=2", plan.held)
        assertEquals("set launch_client=legacy and removed unhealthy_phoenix_launches", plan.change)
        assertFalse(plan.unexpected)
        assertEquals(
            doc(pinnedEntry, "<string name=\"last_launch_client\">phoenix</string>", "<boolean name=\"other\" value=\"true\" />"),
            plan.newText,
        )
        // Pinning is stable: the result needs nothing more.
        assertNull(LaunchClientPrefs.plan(plan.newText).newText)
    }

    @Test fun alreadyLegacyIsLeftAlone() {
        val plan = LaunchClientPrefs.plan(doc(pinnedEntry, "<string name=\"last_launch_client\">legacy</string>"))
        assertNull(plan.newText)
        assertEquals("launch_client=legacy", plan.held)
        assertFalse(plan.unexpected)
    }

    @Test fun legacyWithTheMarkerOnlyDropsTheMarker() {
        val plan = LaunchClientPrefs.plan(doc(pinnedEntry, "<int name=\"unhealthy_phoenix_launches\" value=\"1\" />"))
        assertEquals("removed unhealthy_phoenix_launches", plan.change)
        assertEquals(doc(pinnedEntry), plan.newText)
    }

    @Test fun aMissingFileIsWrittenSoDiscordsDefaultDoesNotDecide() {
        val plan = LaunchClientPrefs.plan(null)
        assertEquals(doc(pinnedEntry), plan.newText)
        assertEquals("no saved choice", plan.held)
        assertEquals("set launch_client=legacy", plan.change)
        assertFalse(plan.unexpected)
        assertNull(LaunchClientPrefs.plan(plan.newText).newText)
    }

    @Test fun anEmptyMapOrNoLaunchClientGetsOne() {
        val empty = LaunchClientPrefs.plan("$head<map />\n")
        assertEquals("$head<map>\n    $pinnedEntry\n</map>\n", empty.newText)
        assertEquals("no launch_client", empty.held)
        // Discord saves other things in this file before anyone chooses, so this is an ordinary file.
        assertFalse(empty.unexpected)
        val none = LaunchClientPrefs.plan(doc("<string name=\"last_launch_client\">phoenix</string>"))
        assertEquals(doc(pinnedEntry, "<string name=\"last_launch_client\">phoenix</string>"), none.newText)
    }

    @Test fun aSwitchForcedByDiscordsServersIsUndoneAndNamed() {
        val rollout = arrayOf(
            "<string name=\"rollout_owner_id\">123456789012345678</string>",
            "<string name=\"rollout_client\">phoenix</string>",
            "<int name=\"rollout_version\" value=\"4\" />",
        )
        val plan = LaunchClientPrefs.plan(doc("<string name=\"launch_client\">phoenix</string>", *rollout))
        // The rollout's own entries stay: Discord then takes it as done and doesn't ask again.
        assertEquals(doc(pinnedEntry, *rollout), plan.newText)
        assertEquals("launch_client=phoenix, rollout_client=phoenix", plan.held)
        assertFalse(plan.unexpected)
        // The next start says so too, without the account's id.
        assertEquals("launch_client=legacy, rollout_client=phoenix", LaunchClientPrefs.plan(plan.newText).held)
    }

    @Test fun unknownValuesTypesAndDuplicatesAreReplacedAndFlagged() {
        val odd = LaunchClientPrefs.plan(doc("<string name=\"launch_client\">hybrid</string>"))
        assertTrue(odd.unexpected)
        assertEquals(doc(pinnedEntry), odd.newText)
        val wrongType = LaunchClientPrefs.plan(doc("<int name=\"launch_client\" value=\"1\" />"))
        assertEquals("launch_client=1 (int)", wrongType.held)
        assertEquals(doc(pinnedEntry), wrongType.newText)
        val twice = LaunchClientPrefs.plan(doc(pinnedEntry, pinnedEntry))
        assertEquals(doc(pinnedEntry), twice.newText)
    }

    @Test fun namesOnlyMatchWholeAttributesAndEscapedTextIsNotAnEntry() {
        val text = doc(
            "<string name=\"launch_client_old\">phoenix</string>",
            "<string name=\"note\">&lt;string name=&quot;launch_client&quot;&gt;phoenix&lt;/string&gt;</string>",
            "<set name=\"s\">\n        <string>launch_client</string>\n    </set>",
            pinnedEntry,
        )
        val c = LaunchClientPrefs.read(text)!!
        assertEquals(1, c.launchClient.size)
        assertTrue(LaunchClientPrefs.isPinned(c))
        assertNull(LaunchClientPrefs.plan(text).newText)
    }

    @Test fun escapedValuesAreReadAndLongOnesShortened() {
        val c = LaunchClientPrefs.read(doc("<string name=\"launch_client\">a&amp;b&#33;</string>"))!!
        assertEquals("a&b!", c.launchClient[0].value)
        val long = LaunchClientPrefs.plan(doc("<string name=\"launch_client\">" + "x".repeat(100) + "</string>"))
        assertEquals("launch_client=" + "x".repeat(40) + "…", long.held)
    }

    @Test fun aNumericReferenceToNoCharacterIsKeptAsWrittenInsteadOfThrowing() {
        val text = doc("<string name=\"launch_client\">&#x110000;&#99999999999;</string>")
        assertEquals("&#x110000;&#99999999999;", LaunchClientPrefs.read(text)!!.launchClient[0].value)
        val plan = LaunchClientPrefs.plan(text)
        assertTrue(plan.unexpected)
        assertTrue(plan.newText!!.contains(pinnedEntry))
    }

    @Test fun notAPreferencesFileIsLeftAlone() {
        val plan = LaunchClientPrefs.plan("garbage")
        assertNull(plan.newText)
        assertTrue(plan.unexpected)
        assertNull(LaunchClientPrefs.read("garbage"))
    }

    // --- the tweak, on files ---

    private fun withLog(block: () -> Unit): List<String> {
        val lines = ArrayList<String>()
        val before = Logger.sink
        Logger.sink = LogSink { level, message, _ -> lines += "$level $message" }
        try {
            block()
        } finally {
            Logger.sink = before
        }
        return lines
    }

    @Test fun pinsTheFileOnceAndLogsOnePhoenixLine() {
        val prefs = tmp.newFolder("shared_prefs")
        val file = File(prefs, LaunchClientPrefs.FILE)
        file.writeText(doc("<string name=\"launch_client\">phoenix</string>", "<int name=\"unhealthy_phoenix_launches\" value=\"3\" />"))
        var result: dev.fushicho.loader.logic.TweakResult? = null
        val log = withLog { result = PinReactNative.pin(prefs) }
        assertEquals(doc(pinnedEntry), file.readText())
        assertEquals(listOf("launch_client=legacy"), result!!.found)
        assertEquals(1, log.count { it.contains("phoenix:") })
        assertTrue(log.single { it.contains("phoenix:") }.contains("held launch_client=phoenix, unhealthy_phoenix_launches=3; set launch_client=legacy and removed unhealthy_phoenix_launches"))
        // No staged file is left behind.
        assertEquals(listOf(LaunchClientPrefs.FILE), prefs.list()!!.toList())

        val modified = file.lastModified()
        val again = withLog { result = PinReactNative.pin(prefs) }
        assertTrue(again.single { it.contains("phoenix:") }.contains("nothing to do"))
        assertEquals(modified, file.lastModified())
        assertEquals("active", TweakReport.state(true, result, null))
    }

    @Test fun noFileYetGetsOne() {
        val prefs = File(tmp.root, "shared_prefs") // a fresh Discord has no such folder either
        var result: dev.fushicho.loader.logic.TweakResult? = null
        val log = withLog { result = PinReactNative.pin(prefs) }
        assertEquals(doc(pinnedEntry), File(prefs, LaunchClientPrefs.FILE).readText())
        assertEquals(listOf(LaunchClientPrefs.FILE), prefs.list()!!.toList())
        assertTrue(log.single { it.contains("phoenix:") }.contains("held no saved choice; set launch_client=legacy"))
        assertEquals("active", TweakReport.state(true, result, null))
        assertNotNull(result!!.note)
    }

    @Test fun anOrdinaryFileIsNotCalledUnexpectedInTheLog() {
        val prefs = tmp.newFolder("shared_prefs")
        File(prefs, LaunchClientPrefs.FILE).writeText(doc("<string name=\"launch_client\">phoenix</string>"))
        val first = withLog { PinReactNative.pin(prefs) }.single { it.contains("phoenix:") }
        val second = withLog { PinReactNative.pin(prefs) }.single { it.contains("phoenix:") }
        for (line in listOf(first, second)) assertFalse(line, line.contains("unexpected"))
    }

    @Test fun aBackupIsWhatCountsAndIsRemovedAfterPinning() {
        val prefs = tmp.newFolder("shared_prefs")
        val file = File(prefs, LaunchClientPrefs.FILE)
        val backup = File(prefs, LaunchClientPrefs.FILE + ".bak")
        file.writeText(doc(pinnedEntry))
        backup.writeText(doc("<string name=\"launch_client\">phoenix</string>"))
        val log = withLog { PinReactNative.pin(prefs) }
        assertFalse(backup.exists())
        assertEquals(doc(pinnedEntry), file.readText())
        assertTrue(log.single { it.contains("phoenix:") }.contains("removed the .bak"))
    }

    @Test fun aFileThatIsNotPreferencesIsNotTouched() {
        val prefs = tmp.newFolder("shared_prefs")
        val file = File(prefs, LaunchClientPrefs.FILE)
        file.writeText("not xml")
        val log = withLog { PinReactNative.pin(prefs) }
        assertEquals("not xml", file.readText())
        assertTrue(log.single { it.contains("phoenix:") }.contains("unexpected contents"))
    }

    @Test fun pinGoesFirstAndCanBeSwitchedOff() {
        assertEquals("pinReactNative", NativeTweaks.all.first().id)
        assertTrue(PinReactNative.default)
        val off = TweakRunner.applyAll(listOf(PinReactNative), mapOf("tweaks" to mapOf("pinReactNative" to false)), javaClass.classLoader!!)
        assertEquals("off", off.single().state)
    }
}
