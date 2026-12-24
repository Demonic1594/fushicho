package dev.fushicho.loader

import android.view.MotionEvent
import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.RecoveryLogic
import dev.fushicho.loader.logic.RecoveryLogic.TwoFingerHold
import dev.fushicho.loader.logic.RecoveryLogic.TwoFingerHold.Step
import dev.fushicho.loader.logic.SafeModePolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RecoveryLogicTest {
    @Test fun motionEventValuesAreAndroidsOwn() {
        assertEquals(MotionEvent.ACTION_UP, RecoveryLogic.ACTION_UP)
        assertEquals(MotionEvent.ACTION_CANCEL, RecoveryLogic.ACTION_CANCEL)
        assertEquals(MotionEvent.ACTION_POINTER_DOWN, RecoveryLogic.ACTION_POINTER_DOWN)
        assertEquals(MotionEvent.ACTION_POINTER_UP, RecoveryLogic.ACTION_POINTER_UP)
    }

    @Test fun holdArmsOnSecondFingerInsideTheWindow() {
        val hold = TwoFingerHold(openedAt = 1000)
        assertEquals(Step.NONE, hold.onTouch(0, 1, 1100)) // first finger down
        assertEquals(Step.ARM, hold.onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 2, 1200))
        assertTrue(hold.armed)
        assertEquals(Step.NONE, hold.onTouch(2, 2, 1300)) // moving keeps it
        assertFalse(hold.canUnhook(1000 + RecoveryLogic.HOLD_WINDOW_MS + 1)) // a running hold keeps the hook
        hold.fired()
        assertFalse(hold.armed)
        assertTrue(hold.canUnhook(1000 + RecoveryLogic.HOLD_WINDOW_MS + 1))
    }

    @Test fun holdCancelsWhenAFingerLiftsOrAThirdComes() {
        for (action in listOf(RecoveryLogic.ACTION_POINTER_UP, RecoveryLogic.ACTION_UP, RecoveryLogic.ACTION_CANCEL)) {
            val hold = TwoFingerHold(0)
            assertEquals(Step.ARM, hold.onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 2, 10))
            assertEquals(Step.CANCEL, hold.onTouch(action, 2, 20))
            assertFalse(hold.armed)
        }
        val hold = TwoFingerHold(0)
        hold.onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 2, 10)
        assertEquals(Step.CANCEL, hold.onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 3, 20))
        // A single finger or three fingers never arm.
        assertEquals(Step.NONE, TwoFingerHold(0).onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 3, 10))
    }

    @Test fun holdCannotStartAfterTheWindow() {
        val hold = TwoFingerHold(0)
        assertFalse(hold.canUnhook(RecoveryLogic.HOLD_WINDOW_MS))
        assertEquals(Step.NONE, hold.onTouch(RecoveryLogic.ACTION_POINTER_DOWN, 2, RecoveryLogic.HOLD_WINDOW_MS + 1))
        assertTrue(hold.canUnhook(RecoveryLogic.HOLD_WINDOW_MS + 1))
    }

    @Test fun configChangesKeepEverythingElse() {
        val stored = mapOf<String, Any?>(
            "safeMode" to false,
            "custom" to "kept",
            "plugins" to mapOf("disabled" to listOf("a"), "settings" to mapOf("a" to mapOf("x" to 1.0))),
        )
        val safe = RecoveryLogic.withSafeMode(stored, true)
        assertEquals(true, safe[ConfigModel.SAFE_MODE])
        assertEquals("kept", safe["custom"])
        assertEquals(false, RecoveryLogic.withSafeMode(safe, false)[ConfigModel.SAFE_MODE])
        assertEquals(false, stored["safeMode"]) // the input is not changed

        val off = RecoveryLogic.withAllPluginsOff(stored)
        val plugins = off[ConfigModel.PLUGINS] as Map<*, *>
        assertEquals(true, plugins[RecoveryLogic.TURN_OFF_ALL])
        assertEquals(listOf("a"), plugins[ConfigModel.DISABLED])
        assertEquals(false, off[ConfigModel.SAFE_MODE])
        // ConfigModel keeps the flag as it is.
        assertEquals(true, (ConfigModel.normalize(off).config[ConfigModel.PLUGINS] as Map<*, *>)[RecoveryLogic.TURN_OFF_ALL])
        assertTrue(RecoveryLogic.withAllPluginsOff(emptyMap()).containsKey(ConfigModel.PLUGINS))
    }

    @Test fun noticeOnlyClearsTheFlagTheUserSet() {
        assertTrue(RecoveryLogic.notice(SafeModePolicy.REASON_USER).clearsUserFlag)
        assertFalse(RecoveryLogic.notice(SafeModePolicy.REASON_CRASH_LOOP).clearsUserFlag)
        assertFalse(RecoveryLogic.notice(SafeModePolicy.REASON_CONFIG_UNREADABLE).clearsUserFlag)
        assertFalse(RecoveryLogic.notice("something-new").clearsUserFlag)
        assertEquals("Try again", RecoveryLogic.notice(SafeModePolicy.REASON_CONFIG_UNREADABLE).leaveLabel)
        assertEquals("Leave safe mode", RecoveryLogic.notice(SafeModePolicy.REASON_CRASH_LOOP).leaveLabel)
        assertTrue(RecoveryLogic.notice("something-new").message.contains("something-new"))
        assertTrue(RecoveryLogic.notice(SafeModePolicy.REASON_CRASH_LOOP).message.contains("2 times"))
    }

    @Test fun shortcutIntent() {
        assertTrue(RecoveryLogic.isSafeModeIntent(RecoveryLogic.ACTION_SAFE_MODE))
        assertFalse(RecoveryLogic.isSafeModeIntent("android.intent.action.MAIN"))
        assertFalse(RecoveryLogic.isSafeModeIntent(null))
    }

    @Test fun requestBeforeTheFirstInjectionNeedsNoReload() {
        val r = RecoveryLogic.SafeModeRequests()
        assertFalse(r.injected())
        assertFalse(r.onRequest())
        assertFalse(r.onInjected(safeMode = true))
        assertTrue(r.injected())
    }

    @Test fun requestAfterANormalInjectionReloads() {
        val r = RecoveryLogic.SafeModeRequests()
        assertFalse(r.onInjected(safeMode = false))
        assertTrue(r.onRequest())
        // The reload's injection is in safe mode: nothing more to do.
        assertFalse(r.onInjected(safeMode = true))
    }

    @Test fun requestAlreadyInSafeModeDoesNotReload() {
        val r = RecoveryLogic.SafeModeRequests()
        r.onInjected(safeMode = true)
        assertFalse(r.onRequest())
    }

    @Test fun requestDuringACrashLoopSafeModeReloadsSoTheCoreHoldsTheSavedConfig() {
        val r = RecoveryLogic.SafeModeRequests()
        assertFalse(r.onInjected(safeMode = true, userSafeMode = false))
        assertTrue(r.onRequest())
        // The reload's injection reads the user's safeMode: nothing more to do.
        assertFalse(r.onInjected(safeMode = true, userSafeMode = true))
        assertFalse(r.onRequest())
    }

    @Test fun requestMissedByACrashLoopSafeModeInjectionReloadsOnce() {
        val r = RecoveryLogic.SafeModeRequests()
        assertFalse(r.onRequest()) // saved while the start was reading its settings
        assertTrue(r.onInjected(safeMode = true, userSafeMode = false))
        assertFalse(r.onInjected(safeMode = true, userSafeMode = false))
    }

    @Test fun injectionThatMissedARequestReloadsOnlyOnce() {
        val r = RecoveryLogic.SafeModeRequests()
        assertFalse(r.onRequest()) // saved while the start was reading its settings
        assertTrue(r.onInjected(safeMode = false))
        // Still not safe (the config was overwritten meanwhile): no reload loop.
        assertFalse(r.onInjected(safeMode = false))
    }

    @Test fun requestAlreadyInSafeModeIsNotRepeatedAfterLeavingIt() {
        val r = RecoveryLogic.SafeModeRequests()
        r.onInjected(safeMode = true) // in the user's safe mode
        assertFalse(r.onRequest()) // the shortcut, tapped again
        // "Leave safe mode" reloads into a normal start: it must stay one.
        assertFalse("thrown back into safe mode", r.onInjected(safeMode = false))
    }

    @Test fun requestAfterTheUserLeftSafeModeInDiscordReloads() {
        val r = RecoveryLogic.SafeModeRequests()
        r.onInjected(safeMode = true)
        // Turned off in Fushicho's settings (no reload): the running core is out of safe mode.
        assertTrue(r.onRequest(alreadyOn = false))
        assertFalse(r.onInjected(safeMode = true))
    }

    @Test fun aShortcutTapCountsOnceNotAgainWhenAndroidRecreatesTheScreen() {
        val action = RecoveryLogic.ACTION_SAFE_MODE
        assertTrue("the tap", RecoveryLogic.isNewSafeModeRequest(action, restored = false, flags = 0x10000000))
        assertEquals(android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, RecoveryLogic.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        // Android keeps the intent that started the screen, and hands it over again.
        assertFalse("rotated, or back after Android stopped Discord", RecoveryLogic.isNewSafeModeRequest(action, restored = true, flags = 0x10000000))
        assertFalse("opened from the recent apps", RecoveryLogic.isNewSafeModeRequest(action, restored = false, flags = 0x10000000 or RecoveryLogic.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        assertFalse(RecoveryLogic.isNewSafeModeRequest("android.intent.action.MAIN", restored = false, flags = 0))
    }
}
