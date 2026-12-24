package dev.fushicho.loader

import android.app.ActivityManager
import android.content.Intent
import dev.fushicho.loader.logic.RestartPlan
import dev.fushicho.loader.logic.RestartPlan.Action
import dev.fushicho.loader.logic.RestartPlan.IfCannotReopen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class RestartPlanTest {
    @Test fun flagsAreAndroidsOwn() {
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, RestartPlan.RELAUNCH_FLAGS)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, RestartPlan.FLAG_ACTIVITY_NEW_TASK)
        assertEquals(Intent.FLAG_ACTIVITY_CLEAR_TASK, RestartPlan.FLAG_ACTIVITY_CLEAR_TASK)
        assertEquals(ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE, RestartPlan.IMPORTANCE_VISIBLE)
    }

    @Test fun relaunchOnlyWhenAndroidAllowsIt() {
        val fg = ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        val visible = ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE
        val cached = ActivityManager.RunningAppProcessInfo.IMPORTANCE_CACHED
        for (choice in IfCannotReopen.values()) {
            assertEquals(Action.Relaunch, RestartPlan.decide(fg, true, choice))
            assertEquals(Action.Relaunch, RestartPlan.decide(visible, true, choice))
            // Unknown importance: try, as the loader did before.
            assertEquals(Action.Relaunch, RestartPlan.decide(null, true, choice))
        }
        assertNull(RestartPlan.obstacle(fg, true))
        assertEquals(Action.Refuse("Discord is not in the foreground (importance $cached)"), RestartPlan.decide(cached, true, IfCannotReopen.FAIL))
        assertEquals(Action.CloseOnly("Discord is not in the foreground (importance $cached)"), RestartPlan.decide(cached, true, IfCannotReopen.CLOSE))
        assertEquals(Action.Refuse("Discord has no launcher activity"), RestartPlan.decide(fg, false, IfCannotReopen.FAIL))
        assertEquals(Action.CloseOnly("Discord has no launcher activity"), RestartPlan.decide(fg, false, IfCannotReopen.CLOSE))
    }

    @Test fun failedStart() {
        assertEquals(Action.Refuse("refused"), RestartPlan.afterFailure("refused", IfCannotReopen.FAIL))
        assertEquals(Action.CloseOnly("refused"), RestartPlan.afterFailure("refused", IfCannotReopen.CLOSE))
    }

    @Test fun answers() {
        assertEquals("reopening", RestartPlan.answer(Action.Relaunch))
        assertEquals("closing", RestartPlan.answer(Action.CloseOnly("x")))
        val e = assertThrows(IllegalStateException::class.java) { RestartPlan.answer(Action.Refuse("Discord is not in the foreground")) }
        assertEquals("Discord can't reopen by itself: Discord is not in the foreground", e.message)
    }

    @Test fun options() {
        assertEquals(IfCannotReopen.CLOSE, RestartPlan.options(emptyList()))
        assertEquals(IfCannotReopen.FAIL, RestartPlan.options(listOf(mapOf("ifCannotReopen" to "fail"))))
        assertEquals(IfCannotReopen.CLOSE, RestartPlan.options(listOf(mapOf("ifCannotReopen" to "close"))))
        assertEquals(IfCannotReopen.CLOSE, RestartPlan.options(listOf(emptyMap<String, Any?>())))
        assertThrows(IllegalArgumentException::class.java) { RestartPlan.options(listOf(mapOf("ifCannotReopen" to true))) }
        assertThrows(IllegalArgumentException::class.java) { RestartPlan.options(listOf(1, 2)) }
    }

    @Test fun aCallInTheBackgroundIsNotTheForeground() {
        // Discord keeps a foreground service during a call; Android still blocks starting activities then.
        val service = ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE
        assertEquals(Action.Refuse("Discord is not in the foreground (importance $service)"), RestartPlan.decide(service, true, IfCannotReopen.FAIL))
        assertEquals(Action.CloseOnly("Discord is not in the foreground (importance $service)"), RestartPlan.decide(service, true, IfCannotReopen.CLOSE))
    }
}
