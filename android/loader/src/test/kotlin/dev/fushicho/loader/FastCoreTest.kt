package dev.fushicho.loader

import dev.fushicho.loader.io.FastCoreFiles
import dev.fushicho.loader.logic.FastCorePlan
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakRunner
import dev.fushicho.loader.tweaks.FastCore
import dev.fushicho.loader.tweaks.NativeTweaks
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class FastCoreTest {
    @get:Rule val tmp = TemporaryFolder()

    /** The first bytes of a Hermes bytecode file: the magic number, then the version (little endian). */
    private fun hbc(version: Int, body: String = "core"): ByteArray {
        val magic = intArrayOf(0xC6, 0x1F, 0xBC, 0x03, 0xC1, 0x03, 0x19, 0x1F).map { it.toByte() }.toByteArray()
        val v = ByteArray(4) { i -> (version ushr (8 * i)).toByte() }
        return magic + v + body.toByteArray()
    }

    private fun apk(vararg entries: Pair<String, ByteArray>): File {
        val f = File(tmp.root, "loader.apk")
        ZipOutputStream(f.outputStream()).use { zip ->
            for ((name, bytes) in entries) {
                zip.putNextEntry(ZipEntry(name)); zip.write(bytes); zip.closeEntry()
            }
        }
        return f
    }

    private fun home() = File(tmp.root, "home").apply { mkdirs() }
    private fun files(apk: File?) = FastCoreFiles(home(), apk)

    @Test fun readsTheBytecodeVersionFromAHeader() {
        assertEquals(98, FastCorePlan.versionOf(hbc(98)))
        assertEquals(96, FastCorePlan.versionOf(hbc(96)))
        assertNull("JavaScript text", FastCorePlan.versionOf("/* Fushicho core */ (function(){})".toByteArray()))
        assertNull("cut short", FastCorePlan.versionOf(hbc(98).copyOf(11)))
        assertNull("empty", FastCorePlan.versionOf(ByteArray(0)))
        assertNull("no such version", FastCorePlan.versionOf(hbc(-1)))
    }

    @Test fun aMatchingVersionIsExtractedAndUsed() {
        val f = files(apk("assets/fushicho.98.hbc" to hbc(98)))
        val path = f.choose(98)
        assertEquals(File(home(), "fushicho.hbc").absolutePath, path)
        assertArrayEquals(hbc(98), File(path!!).readBytes())
        assertEquals(listOf("bytecode 98"), f.result.found)
        assertNull(f.result.note)
    }

    @Test fun withoutAMatchThePlainCoreIsUsed() {
        val f = files(apk("assets/fushicho.98.hbc" to hbc(98)))
        assertNull(f.choose(99))
        assertEquals(emptyList<String>(), f.result.found)
        assertEquals("Discord runs bytecode 99, which this Fushicho has no precompiled core for; the plain core is used", f.result.note)
        assertNull(f.choose(null))
        assertEquals("Discord's bytecode version could not be read; the plain core is used", f.result.note)
        assertNull(files(null).choose(98))
    }

    @Test fun aWronglyPackagedFileIsNotUsed() {
        val f = files(apk("assets/fushicho.98.hbc" to hbc(96)))
        assertNull(f.choose(98))
        assertEquals("the packaged bytecode is not version 98; the plain core is used", f.result.note)
    }

    @Test fun aNewLoaderReplacesTheExtractedFile() {
        files(apk("assets/fushicho.98.hbc" to hbc(98, "one"))).apply { choose(98); confirm() }
        val path = files(apk("assets/fushicho.98.hbc" to hbc(98, "two"))).choose(98)
        assertArrayEquals(hbc(98, "two"), File(path!!).readBytes())
    }

    @Test fun aConfirmedStartKeepsUsingIt() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        repeat(5) {
            val f = files(a)
            assertTrue("start $it", f.choose(98) != null)
            f.confirm()
        }
    }

    @Test fun twoUnconfirmedTriesTurnItOffUntilTheCoreChanges() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        assertTrue("first try", files(a).choose(98) != null)
        // The core never called the loader: the next start uses the plain core.
        val second = files(a)
        assertNull("after one failed try", second.choose(98))
        assertEquals("the core didn't start from it last time; the plain core is used this time", second.result.note)
        assertTrue("tried once more", files(a).choose(98) != null)
        repeat(4) {
            val f = files(a)
            assertNull("off after two failed tries (start $it)", f.choose(98))
            assertEquals("the core didn't start from it twice; the plain core is used until Fushicho is updated or you turn this off and on", f.result.note)
        }
        // A new core gets a new chance.
        assertTrue(files(apk("assets/fushicho.98.hbc" to hbc(98, "newer"))).choose(98) != null)
    }

    @Test fun aPlainStartInBetweenDoesNotConfirmIt() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        files(a).choose(98)
        files(a).apply { assertNull(choose(98)); confirm() } // a call from a start on the plain core
        files(a).choose(98)
        assertNull(files(a).choose(98))
        assertNull(files(a).choose(98))
    }

    @Test fun aConfirmedStartClearsAnEarlierFailure() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        files(a).choose(98)
        files(a).choose(98)
        files(a).apply { choose(98); confirm() }
        files(a).choose(98) // fails: the first failure again, not the second
        assertNull(files(a).choose(98))
        assertTrue(files(a).choose(98) != null)
    }

    @Test fun turningItOffClearsWhatWasRemembered() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        repeat(4) { files(a).choose(98) }
        assertNull(files(a).choose(98))
        files(a).forget()
        assertTrue(files(a).choose(98) != null)
    }

    @Test fun ifTheTryCannotBeWrittenDownItIsNotMade() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        File(home(), "fast-core").mkdirs() // a folder where the note should go
        File(home(), "fast-core/x").writeText("x")
        val f = files(a)
        assertNull(f.choose(98))
        assertEquals("could not note the try in fast-core; the plain core is used", f.result.note)
    }

    @Test fun aDamagedNoteIsReadAsNone() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        for (text in listOf("", "garbage", "x y z", "98:1 two 1", "\u0000\u0000")) {
            File(home(), "fast-core").writeText(text)
            assertTrue(text, files(a).choose(98) != null)
        }
    }

    @Test fun isANativeTweakThatReportsWhatHappened() {
        assertTrue(NativeTweaks.all.contains(FastCore))
        assertTrue(FastCore.default)
        try {
            FastCore.result = null
            val before = TweakRunner.applyAll(listOf(FastCore), emptyMap(), javaClass.classLoader!!)
            assertEquals(TweakReport.ACTIVE, before[0].state)
            assertEquals(listOf("waiting for Discord's bundle"), before[0].result!!.found)
            assertTrue(FastCore.wanted(before))
            FastCore.result = files(apk("assets/fushicho.98.hbc" to hbc(98))).apply { choose(97) }.result
            assertEquals(TweakReport.NOT_FOUND, TweakRunner.refresh(listOf(FastCore), before)[0].state)
        } finally {
            FastCore.result = null
        }
    }

    @Test fun isNotWantedWhenOffOrWhenNativeTweaksAreSkipped() {
        val off = TweakRunner.applyAll(listOf(FastCore), mapOf("tweaks" to mapOf("fastCore" to false)), javaClass.classLoader!!)
        assertFalse(FastCore.wanted(off))
        val skipped = TweakRunner.applyAll(listOf(FastCore), emptyMap(), javaClass.classLoader!!, "skipped after failed starts")
        assertFalse(FastCore.wanted(skipped))
        assertFalse(FastCore.wanted(emptyList()))
    }

    @Test fun thePlainCoreInTheSameProcessDoesNotConfirmTheBytecode() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        val f = files(a)
        assertTrue(f.choose(98) != null) // the core never answers, so the user reloads into safe mode
        f.notUsed()
        f.confirm() // the first call of the plain core
        assertNull("the try that failed still counts", files(a).choose(98))
    }

    @Test fun withoutTheBridgeThePlainCoreRunsAndNothingCountsAsAFailure() {
        val a = apk("assets/fushicho.98.hbc" to hbc(98))
        repeat(4) {
            val f = files(a)
            assertNull(f.choose(98, canConfirm = false)) // no call from the core can arrive
            assertEquals("the loader can't hear from the core in this Discord; the plain core is used", f.result.note)
        }
        assertTrue(files(a).choose(98) != null)
    }
}
