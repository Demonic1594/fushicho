package dev.fushicho.loader

import dev.fushicho.loader.logic.CrashReportingTargets
import dev.fushicho.loader.logic.CrashReportingTargets.Kind
import dev.fushicho.loader.logic.MethodShape
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashReportingTargetsTest {
    private val s = "java.lang.String"
    private val cr = CrashReportingTargets.CLASS

    // Discord 357.17 (357017): CrashReporting's 11 declared methods as its loader.log listed them.
    private val discord357 = listOf(
        MethodShape("a", "void", listOf(s, "java.util.Map", s, "com.discord.crash_reporting.g", "boolean"), isStatic = false),
        MethodShape("addBreadcrumbBatchBinary", "void", listOf("java.nio.ByteBuffer"), isStatic = false),
        MethodShape("libdiscoreEmitRustPanic", s, listOf(s, s, s, s), isStatic = true),
        MethodShape("libdiscoreAddBreadcrumb", "void", listOf(s, s, s), isStatic = true),
        MethodShape("b", "void", listOf(cr, s, "java.util.Map", s, "int"), isStatic = true),
        MethodShape("c", "void", listOf("java.lang.Throwable", "boolean"), isStatic = true),
        MethodShape("d", "void", listOf(cr, "java.lang.Throwable"), isStatic = true),
        MethodShape("e", "void", listOf(s, s, "com.discord.crash_reporting.i"), isStatic = true),
        MethodShape("f", "void", listOf("android.content.Context", "io.sentry.r4"), isStatic = true),
        MethodShape("g", "void", listOf("com.discord.crash_reporting.h", s, s), isStatic = true),
        MethodShape("h", "void", listOf("long", s), isStatic = true),
    )

    @Test fun discord357PicksReportAndBreadcrumbSendersBySignature() {
        val sel = CrashReportingTargets.select(discord357)
        assertEquals(
            listOf(
                "CrashReporting.a(String, Map, String, g, boolean)",
                "CrashReporting.addBreadcrumbBatchBinary(ByteBuffer)",
                "CrashReporting.b(CrashReporting, String, Map, String, int)",
                "CrashReporting.c(Throwable, boolean)",
                "CrashReporting.d(CrashReporting, Throwable)",
                "CrashReporting.libdiscoreAddBreadcrumb(String, String, String)",
            ),
            sel.picks.map { it.label },
        )
        assertEquals(
            listOf(Kind.EVENT, Kind.BREADCRUMB, Kind.EVENT, Kind.THROWABLE, Kind.THROWABLE, Kind.BREADCRUMB),
            sel.picks.map { it.kind },
        )
        // Indexes point back at the original list (the real Method array).
        sel.picks.forEach { assertEquals(discord357[it.index], it.shape) }
        assertEquals(
            listOf(
                "CrashReporting.f(Context, r4) starts Sentry",
                "CrashReporting.libdiscoreEmitRustPanic(String, String, String, String) Rust panic path, returns String",
            ),
            sel.skipped.map { "${it.label} ${it.reason}" },
        )
    }

    @Test fun initAndUnknownShapesAreNeverPicked() {
        val picked = CrashReportingTargets.select(discord357).picks.map { it.shape.name }.toSet()
        for (name in listOf("e", "f", "g", "h", "libdiscoreEmitRustPanic")) assertTrue(name, name !in picked)
    }

    @Test fun nonVoidAbstractSyntheticAndSentryTypedMethodsAreNotPicked() {
        val sel = CrashReportingTargets.select(
            listOf(
                MethodShape("x", "boolean", listOf("java.lang.Throwable"), isStatic = true),
                MethodShape("y", "void", listOf("java.lang.Throwable"), isStatic = false, isAbstract = true),
                MethodShape("z", "void", listOf("java.lang.Throwable"), isStatic = false, isSynthetic = true),
                MethodShape("w", "void", listOf("java.lang.Throwable", "io.sentry.SentryLevel"), isStatic = true),
                MethodShape("v", "void", listOf(s, "java.util.Map", s, "com.other.g", "boolean"), isStatic = false),
                MethodShape("u", "void", listOf(s, "java.util.Map", s, "com.discord.crash_reporting.g", "boolean"), isStatic = true),
                MethodShape("addBreadcrumbBatchBinary", "void", listOf("byte[]"), isStatic = false),
            ),
        )
        assertEquals(emptyList<String>(), sel.picks.map { it.label })
        assertEquals(setOf("x returns boolean", "w starts Sentry"), sel.skipped.map { "${it.shape.name} ${it.reason}" }.toSet())
    }

    @Test fun shapeOfARealMethod() {
        val m = CrashReportingTargetsTest::class.java.getDeclaredMethod("sample", Throwable::class.java, Boolean::class.javaPrimitiveType)
        val shape = MethodShape.of(m)
        assertEquals(MethodShape("sample", "void", listOf("java.lang.Throwable", "boolean"), isStatic = false, isPublic = true), shape)
        assertEquals("sample(Throwable, boolean)", shape.shortSignature)
    }

    @Suppress("UNUSED_PARAMETER")
    fun sample(t: Throwable, fatal: Boolean) {}

    // --- status ---

    @Test fun statusIsActiveWhenThrowableSendersAreHooked() {
        val picks = CrashReportingTargets.select(discord357).picks
        val st = CrashReportingTargets.status(classPresent = true, isDisabledHooked = false, hooked = picks)
        assertEquals(picks.map { it.label }, st.found)
        assertEquals(emptyList<String>(), st.missing)
        assertEquals("Discord renamed CrashReporting's methods; its report senders were picked by signature", st.note)
    }

    @Test fun statusIsPartialWithoutThrowableSenders() {
        val breadcrumbsOnly = CrashReportingTargets.select(discord357).picks.filter { it.kind != Kind.THROWABLE }
        val st = CrashReportingTargets.status(true, false, breadcrumbsOnly)
        assertEquals(breadcrumbsOnly.map { it.label }, st.found)
        assertEquals(listOf("CrashReporting report senders"), st.missing)
        val none = CrashReportingTargets.status(true, false, emptyList())
        assertEquals(emptyList<String>(), none.found)
        assertEquals(listOf("CrashReporting report senders"), none.missing)
        assertTrue(none.note!!.contains("Sentry's own start is blocked instead"))
    }

    @Test fun statusForOlderDiscordAndNoClass() {
        val old = CrashReportingTargets.status(true, isDisabledHooked = true, hooked = emptyList())
        assertEquals(listOf("CrashReporting.isDisabled"), old.found)
        assertEquals(emptyList<String>(), old.missing)
        assertNull(old.note)
        val absent = CrashReportingTargets.status(false, false, emptyList())
        assertEquals(emptyList<String>(), absent.found + absent.missing)
        assertEquals("no CrashReporting class in this Discord", absent.note)
    }
}
