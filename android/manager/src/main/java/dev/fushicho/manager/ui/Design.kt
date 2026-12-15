// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Build
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Switch
import android.widget.TextView
import dev.fushicho.manager.core.ColorChoice
import dev.fushicho.manager.core.ColorRoles
import dev.fushicho.manager.core.Palettes
import dev.fushicho.manager.core.SystemPalette
import dev.fushicho.manager.core.Tone

/** Spacing steps, in dp. */
object Space {
    const val XS = 4
    const val S = 8
    const val M = 12
    const val L = 16
    const val XL = 24
    const val XXL = 32
}

/** Corner radii, in dp. */
object Radius {
    const val SMALL = 8
    const val MEDIUM = 12
    const val LARGE = 20
    const val XL = 28
    const val FULL = 100
}

/** The type scale: size in sp, and whether the medium weight is used. */
enum class Type(val sp: Float, val medium: Boolean, val lineExtra: Float = 1.15f) {
    DISPLAY(26f, false, 1.1f),
    HEADLINE(22f, false, 1.1f),
    TITLE(18f, true),
    TITLE_SMALL(16f, true),
    BODY_LARGE(16f, false),
    BODY(14f, false, 1.2f),
    LABEL(14f, true),
    LABEL_SMALL(12f, true),
    CAPTION(12f, false),
    MONO(12f, false, 1.2f),
}

enum class ButtonStyle { PRIMARY, TONAL, OUTLINED, TEXT, DANGER }

/** Background family of a card. */
enum class CardTone { SURFACE, OUTLINED, HIGH, PRIMARY, SECONDARY, ERROR, SUCCESS, WARNING }

/** Motion: short fades and slides, off when the system's animator duration scale is 0. */
object Motion {
    const val SHORT = 150L
    const val MEDIUM = 250L

    fun enabled(): Boolean = ValueAnimator.areAnimatorsEnabled()

    fun fadeIn(view: View, delay: Long = 0, rise: Float = 0f) {
        if (!enabled()) {
            view.alpha = 1f
            view.translationY = 0f
            return
        }
        view.alpha = 0f
        view.translationY = rise
        view.animate().alpha(1f).translationY(0f).setStartDelay(delay).setDuration(MEDIUM).start()
    }

    /** A small "pop" when a step's state changes. */
    fun pop(view: View) {
        if (!enabled()) return
        view.scaleX = 0.6f
        view.scaleY = 0.6f
        view.alpha = 0.4f
        view.animate().scaleX(1f).scaleY(1f).alpha(1f).setDuration(MEDIUM).start()
    }
}

/**
 * The manager's small design system, for plain framework views: colour roles ([ColorRoles]), the
 * type scale, spacing, shapes, and builders for the components every screen uses. One instance
 * per screen, made for its light or dark theme.
 */
class Design(val context: Context, val c: ColorRoles) {
    private val density = context.resources.displayMetrics.density

    fun dp(v: Int): Int = (v * density + 0.5f).toInt()
    fun dpf(v: Float): Float = v * density

    // ------------------------------------------------------------ colours and shapes

    fun container(tone: CardTone): Int = when (tone) {
        CardTone.SURFACE, CardTone.OUTLINED -> c.surface
        CardTone.HIGH -> c.surfaceHigh
        CardTone.PRIMARY -> c.primaryContainer
        CardTone.SECONDARY -> c.secondaryContainer
        CardTone.ERROR -> c.errorContainer
        CardTone.SUCCESS -> c.successContainer
        CardTone.WARNING -> c.warningContainer
    }

    fun onContainer(tone: CardTone): Int = when (tone) {
        CardTone.SURFACE, CardTone.OUTLINED, CardTone.HIGH -> c.onSurface
        CardTone.PRIMARY -> c.onPrimaryContainer
        CardTone.SECONDARY -> c.onSecondaryContainer
        CardTone.ERROR -> c.onErrorContainer
        CardTone.SUCCESS -> c.onSuccessContainer
        CardTone.WARNING -> c.onWarningContainer
    }

    fun toneCard(tone: Tone): CardTone = when (tone) {
        Tone.NEUTRAL -> CardTone.HIGH
        Tone.PRIMARY -> CardTone.PRIMARY
        Tone.SUCCESS -> CardTone.SUCCESS
        Tone.WARNING -> CardTone.WARNING
        Tone.ERROR -> CardTone.ERROR
    }

    fun shape(color: Int, radiusDp: Int, strokeColor: Int = 0, strokeDp: Int = 0): GradientDrawable = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dpf(radiusDp.toFloat())
        if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
    }

    fun circle(color: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
    }

    /** [color] at [alpha] (0..1). */
    fun alpha(color: Int, alpha: Float): Int = ((alpha.coerceIn(0f, 1f) * 255).toInt() shl 24) or (color and 0x00FFFFFF)

    /** Touch feedback over [content], clipped to [radiusDp] (or a circle when [radiusDp] is negative and content is null). */
    fun ripple(content: Drawable?, radiusDp: Int, ink: Int = c.onSurface): RippleDrawable {
        val mask = if (radiusDp < 0) null else shape(0xFF000000.toInt(), radiusDp)
        return RippleDrawable(ColorStateList.valueOf(alpha(ink, 0.14f)), content, mask)
    }

    // ------------------------------------------------------------ text

    fun text(text: CharSequence?, type: Type = Type.BODY, color: Int = c.onSurface): TextView = TextView(context).apply {
        style(this, type, color)
        this.text = text
    }

    fun style(view: TextView, type: Type, color: Int = c.onSurface) {
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, type.sp)
        view.typeface = when {
            type == Type.MONO -> Typeface.MONOSPACE
            type.medium -> Typeface.create("sans-serif-medium", Typeface.NORMAL)
            else -> Typeface.create("sans-serif", Typeface.NORMAL)
        }
        view.setLineSpacing(0f, type.lineExtra)
        view.setTextColor(color)
        view.includeFontPadding = true
    }

    fun add(parent: ViewGroup, view: View, top: Int = 0, bottom: Int = 0): View {
        parent.addView(view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(top)
            bottomMargin = dp(bottom)
        })
        return view
    }

    fun title(parent: ViewGroup, value: CharSequence, type: Type = Type.TITLE_SMALL, color: Int = c.onSurface): TextView =
        text(value, type, color).also { add(parent, it) }

    fun body(parent: ViewGroup, value: CharSequence, secondary: Boolean = false, type: Type = Type.BODY, top: Int = Space.XS): TextView =
        text(value, type, if (secondary) c.onSurfaceVariant else c.onSurface).also { add(parent, it, top = top) }

    /** A section heading (announced as a heading by screen readers). */
    fun section(parent: ViewGroup, value: String): TextView = text(value, Type.LABEL, c.primary).apply {
        setPadding(dp(Space.XS), dp(Space.XL), dp(Space.XS), dp(Space.S))
        isAccessibilityHeading = true
        parent.addView(this)
    }

    // ------------------------------------------------------------ icons

    fun icon(icon: Icon, color: Int = c.onSurfaceVariant, sizeDp: Int = 24): ImageView = ImageView(context).apply {
        setImageDrawable(IconDrawable(icon, color, dp(sizeDp)))
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
    }

    /** An icon in a filled circle (list rows, step states, empty states). */
    fun iconBadge(icon: Icon, background: Int, foreground: Int, sizeDp: Int = 40, iconDp: Int = 22): ImageView = ImageView(context).apply {
        setImageDrawable(IconDrawable(icon, foreground, dp(iconDp)))
        this.background = circle(background)
        val pad = dp((sizeDp - iconDp) / 2)
        setPadding(pad, pad, pad, pad)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
    }

    /** A 48dp round icon button with a tooltip and a spoken label. */
    fun iconButton(icon: Icon, label: String, color: Int = c.onSurfaceVariant, onClick: () -> Unit): ImageView = ImageView(context).apply {
        setImageDrawable(IconDrawable(icon, color, dp(24)))
        val pad = dp(12)
        setPadding(pad, pad, pad, pad)
        background = RippleDrawable(ColorStateList.valueOf(alpha(c.onSurface, 0.14f)), null, null)
        contentDescription = label
        tooltipText = label
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(dp(48), dp(48))
    }

    // ------------------------------------------------------------ buttons

    /** A button: at least 48dp tall, pill shaped, with ripple and a dimmed disabled state. */
    fun button(label: String, style: ButtonStyle = ButtonStyle.TONAL, icon: Icon? = null, onClick: () -> Unit): Button =
        DesignButton(context).apply {
            text = label
            isAllCaps = false
            this@Design.style(this, Type.LABEL)
            gravity = Gravity.CENTER
            minHeight = dp(48)
            minimumHeight = dp(48)
            minWidth = dp(64)
            minimumWidth = dp(64)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            stateListAnimator = null
            val (bg, fg, stroke) = when (style) {
                ButtonStyle.PRIMARY -> Triple(c.primary, c.onPrimary, 0)
                ButtonStyle.TONAL -> Triple(c.secondaryContainer, c.onSecondaryContainer, 0)
                ButtonStyle.OUTLINED -> Triple(0, c.primary, c.outline)
                ButtonStyle.TEXT -> Triple(0, c.primary, 0)
                ButtonStyle.DANGER -> Triple(0, c.error, c.error)
            }
            setTextColor(fg)
            val content = if (bg == 0 && stroke == 0) null else shape(bg, Radius.FULL, stroke, if (stroke != 0) 1 else 0)
            background = ripple(content, Radius.FULL, fg)
            val side = if (style == ButtonStyle.TEXT) dp(12) else dp(if (icon != null) 16 else 24)
            setPadding(side, dp(10), if (style == ButtonStyle.TEXT) dp(12) else dp(24), dp(10))
            if (icon != null) {
                setCompoundDrawablesRelativeWithIntrinsicBounds(IconDrawable(icon, fg, dp(18)), null, null, null)
                compoundDrawablePadding = dp(8)
            }
            setOnClickListener { onClick() }
        }

    /** Buttons side by side, wrapping onto new lines when they don't fit (large fonts, narrow screens). */
    fun buttons(parent: ViewGroup, vararg buttons: View?, top: Int = Space.M, alignEnd: Boolean = false): FlowLayout {
        val row = FlowLayout(context, dp(Space.S), alignEnd)
        buttons.filterNotNull().forEach { row.addView(it) }
        add(parent, row, top = top)
        return row
    }

    // ------------------------------------------------------------ containers

    /** A rounded card; children go in vertically. */
    fun card(parent: ViewGroup?, tone: CardTone = CardTone.SURFACE, paddingDp: Int = Space.L, bottom: Int = Space.M): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = if (tone == CardTone.OUTLINED) shape(c.background, Radius.LARGE, c.outlineVariant, 1)
            else shape(container(tone), Radius.LARGE)
            setPadding(dp(paddingDp), dp(paddingDp), dp(paddingDp), dp(paddingDp))
            clipToOutline = true
            parent?.let { add(it, this, bottom = bottom) }
        }

    /** Makes [view] tappable with a ripple drawn over it. */
    fun clickable(view: View, radiusDp: Int, onClick: () -> Unit) {
        view.foreground = ripple(null, radiusDp)
        view.isClickable = true
        view.isFocusable = true
        view.setOnClickListener { onClick() }
    }

    fun divider(parent: ViewGroup, insetStartDp: Int = 0): View = View(context).apply {
        setBackgroundColor(c.outlineVariant)
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, maxOf(1, dp(1) / 2 + 1)).apply {
            marginStart = dp(insetStartDp)
        })
    }

    /** A small rounded label ("Installed", "Experimental"), coloured by [tone]. */
    fun chip(label: String, tone: Tone = Tone.NEUTRAL, icon: Icon? = null): TextView {
        val card = toneCard(tone)
        val fg = onContainer(card)
        return text(label, Type.LABEL_SMALL, fg).apply {
            background = shape(if (tone == Tone.NEUTRAL) c.surfaceVariant else container(card), Radius.SMALL)
            setPadding(dp(8), dp(3), dp(8), dp(3))
            gravity = Gravity.CENTER_VERTICAL
            maxLines = 2
            if (icon != null) {
                setCompoundDrawablesRelativeWithIntrinsicBounds(IconDrawable(icon, fg, dp(14)), null, null, null)
                compoundDrawablePadding = dp(4)
            }
        }
    }

    // ------------------------------------------------------------ rows

    class Row(val view: LinearLayout, val title: TextView, val subtitle: TextView, val texts: LinearLayout)

    /**
     * A list row: leading icon, title, optional subtitle and a trailing view (chevron, switch,
     * chip). At least 56dp tall; the whole row is the touch target when [onClick] is set.
     */
    fun row(
        parent: ViewGroup,
        icon: Icon?,
        title: CharSequence,
        subtitle: CharSequence? = null,
        trailing: View? = null,
        iconColor: Int = c.onSurfaceVariant,
        onClick: (() -> Unit)? = null,
    ): Row {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(56)
            setPadding(dp(Space.L), dp(Space.M), dp(Space.L), dp(Space.M))
        }
        if (icon != null) {
            row.addView(this.icon(icon, iconColor), LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(Space.L) })
        }
        val texts = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val t = text(title, Type.BODY_LARGE, c.onSurface)
        texts.addView(t)
        val s = text(subtitle, Type.BODY, c.onSurfaceVariant)
        s.visibility = if (subtitle.isNullOrEmpty()) View.GONE else View.VISIBLE
        texts.addView(s)
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (trailing != null) {
            row.addView(trailing, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginStart = dp(Space.M)
            })
        }
        if (onClick != null) {
            row.background = ripple(null, Radius.MEDIUM)
            row.isClickable = true
            row.isFocusable = true
            row.setOnClickListener { onClick() }
        }
        parent.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        return Row(row, t, s, texts)
    }

    fun chevron(): ImageView = icon(Icon.CHEVRON_RIGHT, c.onSurfaceVariant, 20)

    /** A row with a switch; tapping anywhere on the row toggles it. */
    fun switchRow(
        parent: ViewGroup,
        icon: Icon?,
        title: String,
        subtitle: String?,
        checked: Boolean,
        onChange: (Switch, Boolean) -> Unit,
    ): Switch {
        val sw = Switch(context).apply {
            isChecked = checked
            thumbTintList = checkedTint(c.primary, c.outline)
            trackTintList = checkedTint(c.primary, c.onSurfaceVariant)
            contentDescription = title
            setOnCheckedChangeListener { s, on -> onChange(s as Switch, on) }
        }
        val r = row(parent, icon, title, subtitle, sw) { sw.toggle() }
        r.view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        r.texts.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        if (subtitle != null) sw.contentDescription = "$title. $subtitle"
        return sw
    }

    private fun checkedTint(on: Int, off: Int) = ColorStateList(
        arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf(android.R.attr.state_checked), intArrayOf()),
        intArrayOf(alpha(off, 0.38f), on, off),
    )

    // ------------------------------------------------------------ fields

    class Field(val view: LinearLayout, val edit: EditText, private val helper: TextView, private val helperText: String?, private val ui: Design) {
        /** Shows [message] in red under the field, or the helper text again when null. */
        fun error(message: String?) {
            if (message == null) {
                helper.text = helperText
                helper.setTextColor(ui.c.onSurfaceVariant)
                helper.visibility = if (helperText == null) View.GONE else View.VISIBLE
            } else {
                helper.text = message
                helper.setTextColor(ui.c.error)
                helper.visibility = View.VISIBLE
                helper.announceForAccessibility(message)
            }
        }

        val value: String get() = edit.text.toString()
    }

    /** A labelled text field with a helper line (which also shows errors). */
    fun field(parent: ViewGroup, label: String, value: String?, hint: String?, helper: String?, inputType: Int = InputType.TYPE_CLASS_TEXT): Field {
        val box = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val l = text(label, Type.LABEL_SMALL, c.onSurfaceVariant)
        box.addView(l)
        val edit = EditText(context).apply {
            setText(value.orEmpty())
            this.hint = hint
            this.inputType = inputType
            setSingleLine(true)
            this@Design.style(this, Type.BODY_LARGE, c.onSurface)
            setHintTextColor(alpha(c.onSurfaceVariant, 0.7f))
            minHeight = dp(52)
            minimumHeight = dp(52)
            setPadding(dp(Space.L), dp(Space.M), dp(Space.L), dp(Space.M))
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), shape(c.surfaceVariant, Radius.MEDIUM, c.primary, 2))
                addState(intArrayOf(), shape(c.surfaceVariant, Radius.MEDIUM, c.outlineVariant, 1))
            }
            if (Build.VERSION.SDK_INT >= 29) {
                textCursorDrawable = shape(c.primary, 1).apply { setSize(dp(2), dp(20)) }
            }
            contentDescription = label
        }
        l.labelFor = View.generateViewId().also { edit.id = it }
        box.addView(edit, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(Space.XS)
        })
        val h = text(helper, Type.CAPTION, c.onSurfaceVariant).apply {
            setPadding(dp(Space.XS), dp(Space.XS), dp(Space.XS), 0)
            visibility = if (helper == null) View.GONE else View.VISIBLE
        }
        box.addView(h)
        add(parent, box, top = Space.S, bottom = Space.S)
        return Field(box, edit, h, helper, this)
    }

    // ------------------------------------------------------------ banners, empty states, progress

    /** A tinted card with an icon: information, a warning or an error, with an optional action. */
    fun banner(parent: ViewGroup, tone: Tone, title: String?, message: CharSequence, action: Button? = null): LinearLayout {
        val cardTone = toneCard(tone)
        val fg = onContainer(cardTone)
        val card = card(parent, cardTone)
        val head = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
        }
        val icon = when (tone) {
            Tone.ERROR -> Icon.CROSS
            Tone.WARNING -> Icon.WARNING
            Tone.SUCCESS -> Icon.CHECK
            else -> Icon.INFO
        }
        head.addView(this.icon(icon, fg, 24), LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(Space.M) })
        val texts = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        if (title != null) texts.addView(text(title, Type.TITLE_SMALL, fg))
        texts.addView(text(message, Type.BODY, fg).apply { if (title != null) setPadding(0, dp(2), 0, 0) })
        head.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        card.addView(head)
        if (action != null) buttons(card, action)
        return card
    }

    /** A centred illustration-free empty state: icon, title, text and an optional action. */
    fun empty(parent: ViewGroup, icon: Icon, title: String, message: String, action: Button? = null): LinearLayout {
        val box = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(Space.XL), dp(Space.XXL), dp(Space.XL), dp(Space.XXL))
        }
        box.addView(iconBadge(icon, c.secondaryContainer, c.onSecondaryContainer, 72, 32))
        box.addView(text(title, Type.TITLE, c.onSurface).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(Space.L), 0, 0)
        })
        box.addView(text(message, Type.BODY, c.onSurfaceVariant).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(Space.S), 0, 0)
        })
        if (action != null) {
            box.addView(action, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(Space.L)
            })
        }
        add(parent, box)
        return box
    }

    fun progress(): ProgressBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = 100
        progressTintList = ColorStateList.valueOf(c.primary)
        indeterminateTintList = ColorStateList.valueOf(c.primary)
        progressBackgroundTintList = ColorStateList.valueOf(c.surfaceVariant)
    }

    companion object {
        /** The colour roles for a screen: Fushicho's palette, or the system's on Android 12+ when chosen. */
        fun roles(context: Context, dark: Boolean, choice: ColorChoice): ColorRoles {
            if (!ColorChoice.useSystem(choice, Build.VERSION.SDK_INT)) return Palettes.fushicho(dark)
            return Palettes.system(dark) { palette, tone -> context.getColor(systemColor(palette, tone)) }
        }

        private fun systemColor(palette: SystemPalette, tone: Int): Int {
            val i = Palettes.SYSTEM_TONES.indexOf(tone).coerceAtLeast(0)
            return when (palette) {
                SystemPalette.ACCENT1 -> ACCENT1[i]
                SystemPalette.ACCENT2 -> ACCENT2[i]
                SystemPalette.NEUTRAL1 -> NEUTRAL1[i]
                SystemPalette.NEUTRAL2 -> NEUTRAL2[i]
            }
        }

        private val ACCENT1 = intArrayOf(
            android.R.color.system_accent1_0, android.R.color.system_accent1_10, android.R.color.system_accent1_50,
            android.R.color.system_accent1_100, android.R.color.system_accent1_200, android.R.color.system_accent1_300,
            android.R.color.system_accent1_400, android.R.color.system_accent1_500, android.R.color.system_accent1_600,
            android.R.color.system_accent1_700, android.R.color.system_accent1_800, android.R.color.system_accent1_900,
            android.R.color.system_accent1_1000,
        )
        private val ACCENT2 = intArrayOf(
            android.R.color.system_accent2_0, android.R.color.system_accent2_10, android.R.color.system_accent2_50,
            android.R.color.system_accent2_100, android.R.color.system_accent2_200, android.R.color.system_accent2_300,
            android.R.color.system_accent2_400, android.R.color.system_accent2_500, android.R.color.system_accent2_600,
            android.R.color.system_accent2_700, android.R.color.system_accent2_800, android.R.color.system_accent2_900,
            android.R.color.system_accent2_1000,
        )
        private val NEUTRAL1 = intArrayOf(
            android.R.color.system_neutral1_0, android.R.color.system_neutral1_10, android.R.color.system_neutral1_50,
            android.R.color.system_neutral1_100, android.R.color.system_neutral1_200, android.R.color.system_neutral1_300,
            android.R.color.system_neutral1_400, android.R.color.system_neutral1_500, android.R.color.system_neutral1_600,
            android.R.color.system_neutral1_700, android.R.color.system_neutral1_800, android.R.color.system_neutral1_900,
            android.R.color.system_neutral1_1000,
        )
        private val NEUTRAL2 = intArrayOf(
            android.R.color.system_neutral2_0, android.R.color.system_neutral2_10, android.R.color.system_neutral2_50,
            android.R.color.system_neutral2_100, android.R.color.system_neutral2_200, android.R.color.system_neutral2_300,
            android.R.color.system_neutral2_400, android.R.color.system_neutral2_500, android.R.color.system_neutral2_600,
            android.R.color.system_neutral2_700, android.R.color.system_neutral2_800, android.R.color.system_neutral2_900,
            android.R.color.system_neutral2_1000,
        )
    }
}

/** A framework button whose disabled state is dimmed (framework buttons without a theme style don't show it). */
class DesignButton(context: Context) : Button(context, null, 0, 0) {
    override fun setEnabled(enabled: Boolean) {
        super.setEnabled(enabled)
        alpha = if (enabled) 1f else 0.38f
    }
}
