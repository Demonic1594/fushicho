// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * The colours of the manager's screens, by role (in the spirit of Material 3's colour roles).
 * Colours are ARGB ints. Every `on*` role is the text and icon colour for the role it names; the
 * pairs in [textPairs] keep a contrast ratio of at least [Contrast.TEXT] (WCAG AA for body text).
 */
data class ColorRoles(
    val dark: Boolean,
    /** Behind everything (window, top bar). */
    val background: Int,
    /** Cards and list groups. */
    val surface: Int,
    /** Raised things: dialogs, sheets, the bottom bar. */
    val surfaceHigh: Int,
    /** Chips, text fields, the log box. */
    val surfaceVariant: Int,
    /** Borders of outlined buttons and focused fields. */
    val outline: Int,
    /** Dividers and card borders. */
    val outlineVariant: Int,
    val onSurface: Int,
    /** Secondary text. */
    val onSurfaceVariant: Int,
    val primary: Int,
    val onPrimary: Int,
    val primaryContainer: Int,
    val onPrimaryContainer: Int,
    val secondaryContainer: Int,
    val onSecondaryContainer: Int,
    val error: Int,
    val onError: Int,
    val errorContainer: Int,
    val onErrorContainer: Int,
    val success: Int,
    val successContainer: Int,
    val onSuccessContainer: Int,
    val warning: Int,
    val warningContainer: Int,
    val onWarningContainer: Int,
) {
    /** Foreground/background pairs that carry text, as (name, foreground, background). */
    fun textPairs(): List<Triple<String, Int, Int>> {
        val out = ArrayList<Triple<String, Int, Int>>()
        for ((bgName, bg) in listOf("background" to background, "surface" to surface, "surfaceHigh" to surfaceHigh)) {
            out += Triple("onSurface/$bgName", onSurface, bg)
            out += Triple("onSurfaceVariant/$bgName", onSurfaceVariant, bg)
            out += Triple("primary/$bgName", primary, bg)
            out += Triple("error/$bgName", error, bg)
            out += Triple("success/$bgName", success, bg)
            out += Triple("warning/$bgName", warning, bg)
        }
        out += Triple("onSurface/surfaceVariant", onSurface, surfaceVariant)
        out += Triple("onSurfaceVariant/surfaceVariant", onSurfaceVariant, surfaceVariant)
        out += Triple("onPrimary/primary", onPrimary, primary)
        out += Triple("onPrimaryContainer/primaryContainer", onPrimaryContainer, primaryContainer)
        out += Triple("onSecondaryContainer/secondaryContainer", onSecondaryContainer, secondaryContainer)
        out += Triple("onError/error", onError, error)
        out += Triple("onErrorContainer/errorContainer", onErrorContainer, errorContainer)
        out += Triple("onSuccessContainer/successContainer", onSuccessContainer, successContainer)
        out += Triple("onWarningContainer/warningContainer", onWarningContainer, warningContainer)
        return out
    }
}

/** Contrast ratios as defined by WCAG 2 (relative luminance of sRGB colours). */
object Contrast {
    /** Normal-size text (WCAG AA). */
    const val TEXT = 4.5

    fun luminance(color: Int): Double {
        fun channel(shift: Int): Double {
            val v = ((color shr shift) and 0xFF) / 255.0
            return if (v <= 0.03928) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }

    /** From 1 (same colour) to 21 (black on white). Alpha is ignored. */
    fun ratio(a: Int, b: Int): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    /** Mixes [from] towards [to]; [amount] 0 gives [from], 1 gives [to]. The result is opaque. */
    fun blend(from: Int, to: Int, amount: Double): Int {
        val t = amount.coerceIn(0.0, 1.0)
        fun ch(shift: Int): Int {
            val a = (from shr shift) and 0xFF
            val b = (to shr shift) and 0xFF
            return (a + (b - a) * t + 0.5).toInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
    }

    /**
     * [fg], moved towards black or white (whichever gives more contrast on [bg]) just far enough to
     * reach [minRatio]. Used for colours the manager doesn't choose itself (the system's Material You
     * palette), so text stays readable whatever the wallpaper.
     */
    fun ensure(fg: Int, bg: Int, minRatio: Double = TEXT): Int {
        if (ratio(fg, bg) >= minRatio) return fg or (0xFF shl 24)
        val target = if (ratio(WHITE, bg) >= ratio(BLACK, bg)) WHITE else BLACK
        var step = 1
        while (step <= 20) {
            val c = blend(fg, target, step / 20.0)
            if (ratio(c, bg) >= minRatio) return c
            step++
        }
        return target
    }

    private const val WHITE = 0xFFFFFFFF.toInt()
    private const val BLACK = 0xFF000000.toInt()
}

/** The five tonal palettes Android 12+ derives from the wallpaper (android.R.color.system_*). */
enum class SystemPalette { ACCENT1, ACCENT2, NEUTRAL1, NEUTRAL2 }

object Palettes {
    /** Tones Android offers for each [SystemPalette] (system_accent1_0 ... system_accent1_1000). */
    val SYSTEM_TONES = listOf(0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000)

    /** The Fushicho palette: phoenix orange and ember on warm near-black or warm white. */
    fun fushicho(dark: Boolean): ColorRoles = if (dark) DARK else LIGHT

    /**
     * Material You colours from the system's tonal palettes, read through [tone] (a palette and one
     * of [SYSTEM_TONES]). Status colours (error, success, warning) stay Fushicho's own, and every
     * text colour is checked against its background with [Contrast.ensure].
     */
    fun system(dark: Boolean, tone: (SystemPalette, Int) -> Int): ColorRoles {
        val a1 = { t: Int -> tone(SystemPalette.ACCENT1, t) }
        val a2 = { t: Int -> tone(SystemPalette.ACCENT2, t) }
        val n1 = { t: Int -> tone(SystemPalette.NEUTRAL1, t) }
        val n2 = { t: Int -> tone(SystemPalette.NEUTRAL2, t) }
        val status = fushicho(dark)
        val raw = if (dark) ColorRoles(
            dark = true,
            background = n1(900), surface = Contrast.blend(n1(900), n2(800), 0.6), surfaceHigh = n2(800), surfaceVariant = n2(700),
            outline = n2(400), outlineVariant = n2(700),
            onSurface = n1(100), onSurfaceVariant = n2(200),
            primary = a1(200), onPrimary = a1(800), primaryContainer = a1(700), onPrimaryContainer = a1(100),
            secondaryContainer = a2(700), onSecondaryContainer = a2(100),
            error = status.error, onError = status.onError, errorContainer = status.errorContainer, onErrorContainer = status.onErrorContainer,
            success = status.success, successContainer = status.successContainer, onSuccessContainer = status.onSuccessContainer,
            warning = status.warning, warningContainer = status.warningContainer, onWarningContainer = status.onWarningContainer,
        ) else ColorRoles(
            dark = false,
            background = n1(10), surface = n1(50), surfaceHigh = n2(100), surfaceVariant = n2(100),
            outline = n2(500), outlineVariant = n2(200),
            onSurface = n1(900), onSurfaceVariant = n2(700),
            primary = a1(600), onPrimary = a1(0), primaryContainer = a1(100), onPrimaryContainer = a1(900),
            secondaryContainer = a2(100), onSecondaryContainer = a2(900),
            error = status.error, onError = status.onError, errorContainer = status.errorContainer, onErrorContainer = status.onErrorContainer,
            success = status.success, successContainer = status.successContainer, onSuccessContainer = status.onSuccessContainer,
            warning = status.warning, warningContainer = status.warningContainer, onWarningContainer = status.onWarningContainer,
        )
        return readable(raw)
    }

    /** [roles] with every text colour adjusted to be readable on all the backgrounds it is used on. */
    fun readable(roles: ColorRoles): ColorRoles {
        val backs = listOf(roles.background, roles.surface, roles.surfaceHigh)
        fun onAll(fg: Int, extra: List<Int> = emptyList()): Int {
            var c = fg
            repeat(3) { for (bg in backs + extra) c = Contrast.ensure(c, bg) }
            return c
        }
        val primary = onAll(roles.primary)
        return roles.copy(
            onSurface = onAll(roles.onSurface, listOf(roles.surfaceVariant)),
            onSurfaceVariant = onAll(roles.onSurfaceVariant, listOf(roles.surfaceVariant)),
            primary = primary,
            onPrimary = Contrast.ensure(roles.onPrimary, primary),
            onPrimaryContainer = Contrast.ensure(roles.onPrimaryContainer, roles.primaryContainer),
            onSecondaryContainer = Contrast.ensure(roles.onSecondaryContainer, roles.secondaryContainer),
            error = onAll(roles.error),
            success = onAll(roles.success),
            warning = onAll(roles.warning),
        )
    }

    private fun c(rgb: Long): Int = (rgb or 0xFF000000).toInt()

    private val DARK = ColorRoles(
        dark = true,
        background = c(0x14110F), surface = c(0x1E1A17), surfaceHigh = c(0x29231F), surfaceVariant = c(0x352D28),
        outline = c(0x9A8C84), outlineVariant = c(0x4D433D),
        onSurface = c(0xEFE0D8), onSurfaceVariant = c(0xD6C3B8),
        primary = c(0xFFB38A), onPrimary = c(0x4F1D00), primaryContainer = c(0x7A3412), onPrimaryContainer = c(0xFFDBCB),
        secondaryContainer = c(0x5B4033), onSecondaryContainer = c(0xFFDCCD),
        error = c(0xFFB4AB), onError = c(0x690005), errorContainer = c(0x8C1D18), onErrorContainer = c(0xFFDAD6),
        success = c(0x8ED69A), successContainer = c(0x1F4D28), onSuccessContainer = c(0xB4F2BE),
        warning = c(0xF0C35A), warningContainer = c(0x5B4300), onWarningContainer = c(0xFFE09E),
    )

    private val LIGHT = ColorRoles(
        dark = false,
        background = c(0xFFF8F5), surface = c(0xFCEEE7), surfaceHigh = c(0xF6E4DB), surfaceVariant = c(0xF1DCD1),
        outline = c(0x857369), outlineVariant = c(0xD8C2B7),
        onSurface = c(0x221A15), onSurfaceVariant = c(0x52443C),
        primary = c(0x9C3D00), onPrimary = c(0xFFFFFF), primaryContainer = c(0xFFDBCB), onPrimaryContainer = c(0x341000),
        secondaryContainer = c(0xFFDCCD), onSecondaryContainer = c(0x2C160B),
        error = c(0xB3261E), onError = c(0xFFFFFF), errorContainer = c(0xFFDAD6), onErrorContainer = c(0x410002),
        success = c(0x2A6B35), successContainer = c(0xB4F2BE), onSuccessContainer = c(0x002108),
        warning = c(0x765A00), warningContainer = c(0xFFE09E), onWarningContainer = c(0x251A00),
    )
}
