// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.State
import dev.fushicho.manager.core.BaseTheme
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.ThemeChoice
import dev.fushicho.manager.core.Themes

/**
 * Colours of the manager's screens. On Android 12+ they come from the system's Material You
 * palettes (android.R.color.system_*), which follow the wallpaper; before that, fixed colours.
 */
class Palette(
    val dark: Boolean,
    val background: Int,
    val card: Int,
    val text: Int,
    val textSecondary: Int,
    val accent: Int,
    val onAccent: Int,
    val tonal: Int,
    val onTonal: Int,
    val error: Int,
    val success: Int,
    val warning: Int,
) {
    companion object {
        fun of(context: Context, dark: Boolean): Palette {
            if (Themes.dynamicColors(Build.VERSION.SDK_INT)) {
                fun c(id: Int) = context.getColor(id)
                return if (dark) Palette(
                    dark = true,
                    background = c(android.R.color.system_neutral1_900),
                    card = c(android.R.color.system_neutral2_800),
                    text = c(android.R.color.system_neutral1_100),
                    textSecondary = c(android.R.color.system_neutral2_200),
                    accent = c(android.R.color.system_accent1_200),
                    onAccent = c(android.R.color.system_accent1_800),
                    tonal = c(android.R.color.system_accent2_700),
                    onTonal = c(android.R.color.system_accent2_100),
                    error = 0xFFF2B8B5.toInt(), success = 0xFF81C784.toInt(), warning = 0xFFFFB960.toInt(),
                ) else Palette(
                    dark = false,
                    background = c(android.R.color.system_neutral1_10),
                    card = c(android.R.color.system_neutral2_50),
                    text = c(android.R.color.system_neutral1_900),
                    textSecondary = c(android.R.color.system_neutral2_700),
                    accent = c(android.R.color.system_accent1_600),
                    onAccent = c(android.R.color.system_accent1_0),
                    tonal = c(android.R.color.system_accent2_100),
                    onTonal = c(android.R.color.system_accent2_900),
                    error = 0xFFB3261E.toInt(), success = 0xFF2E7D32.toInt(), warning = 0xFF8A5100.toInt(),
                )
            }
            return if (dark) Palette(
                true, 0xFF141316.toInt(), 0xFF242226.toInt(), 0xFFE6E1E5.toInt(), 0xFFC9C5CA.toInt(),
                0xFFFFB4A1.toInt(), 0xFF611200.toInt(), 0xFF7A2B18.toInt(), 0xFFFFDBD1.toInt(),
                0xFFF2B8B5.toInt(), 0xFF81C784.toInt(), 0xFFFFB960.toInt(),
            ) else Palette(
                false, 0xFFFCF8F7.toInt(), 0xFFF1ECEA.toInt(), 0xFF1D1B1A.toInt(), 0xFF4D4645.toInt(),
                0xFFA53D23.toInt(), 0xFFFFFFFF.toInt(), 0xFFFFDBD1.toInt(), 0xFF3B0900.toInt(),
                0xFFB3261E.toInt(), 0xFF2E7D32.toInt(), 0xFF8A5100.toInt(),
            )
        }
    }
}

/**
 * Base of every manager screen: applies the chosen theme (see [Themes]), counts the screen as
 * visible for the background rules ([State.appVisible]), pads the content for the system bars
 * (Android 15 draws apps edge to edge) and offers small builders for cards, rows and buttons.
 */
abstract class ScreenActivity : Activity() {
    protected lateinit var palette: Palette
        private set
    private var appliedTheme: ThemeChoice? = null

    protected val settings by lazy { getSharedPreferences(ManagerKeys.PREFS, MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        val choice = themeChoice()
        appliedTheme = choice
        setTheme(themeStyle(Themes.base(choice, Build.VERSION.SDK_INT)))
        super.onCreate(savedInstanceState)
        palette = Palette.of(this, isDark())
        window.setBackgroundDrawable(ColorDrawable(palette.background))
        actionBar?.apply {
            setBackgroundDrawable(ColorDrawable(palette.background))
            elevation = 0f
        }
    }

    override fun onStart() {
        super.onStart()
        State.onActivityStarted()
    }

    override fun onStop() {
        State.onActivityStopped()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        if (appliedTheme != themeChoice() && canRecreate()) recreate()
    }

    /** False while recreating the screen would interrupt work (see MainActivity). */
    protected open fun canRecreate(): Boolean = true

    override fun onNavigateUp(): Boolean {
        finish()
        return true
    }

    protected fun themeChoice(): ThemeChoice = ThemeChoice.fromKey(settings.getString(ManagerKeys.THEME, null))

    protected fun appliedThemeChoice(): ThemeChoice? = appliedTheme

    private fun themeStyle(base: BaseTheme): Int = when (base) {
        BaseTheme.LIGHT -> android.R.style.Theme_DeviceDefault_Light
        BaseTheme.DARK -> android.R.style.Theme_DeviceDefault
        BaseTheme.DAY_NIGHT ->
            if (Build.VERSION.SDK_INT >= Themes.DAY_NIGHT_SDK) android.R.style.Theme_DeviceDefault_DayNight
            else android.R.style.Theme_DeviceDefault_Light
    }

    protected fun systemNight(config: Configuration = resources.configuration): Boolean =
        (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun isDark(): Boolean = Themes.isDark(Themes.base(themeChoice(), Build.VERSION.SDK_INT), systemNight())

    // ------------------------------------------------------------ layout

    /** A scrolling column as the screen's content. */
    protected fun setScreen(title: String, up: Boolean): LinearLayout {
        this.title = title
        actionBar?.setDisplayHomeAsUpEnabled(up)
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(24))
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(column)
        }
        padForSystemBars(scroll)
        setContentView(scroll)
        return column
    }

    /** Android 15 lays apps out edge to edge: keep content clear of the bars, the cutout and the keyboard. */
    protected fun padForSystemBars(view: View) {
        if (Build.VERSION.SDK_INT < 35) return
        val base = intArrayOf(view.paddingLeft, view.paddingTop, view.paddingRight, view.paddingBottom)
        view.setOnApplyWindowInsetsListener { v, insets ->
            val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            v.setPadding(base[0] + i.left, base[1] + i.top, base[2] + i.right, base[3] + i.bottom)
            insets
        }
    }

    protected fun card(parent: ViewGroup? = null, color: Int = palette.card): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(color, dp(20).toFloat())
        setPadding(dp(16), dp(14), dp(16), dp(14))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { bottomMargin = dp(12) }
        parent?.addView(this)
    }

    protected fun heading(parent: ViewGroup, text: String): TextView = TextView(this).apply {
        this.text = text
        setTextColor(palette.accent)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setPadding(dp(4), dp(16), dp(4), dp(8))
        parent.addView(this)
    }

    protected fun title(parent: ViewGroup, text: String, size: Float = 18f): TextView = TextView(this).apply {
        this.text = text
        setTextColor(palette.text)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        parent.addView(this)
    }

    protected fun body(parent: ViewGroup, text: CharSequence, secondary: Boolean = false, size: Float = 14f): TextView =
        TextView(this).apply {
            this.text = text
            setTextColor(if (secondary) palette.textSecondary else palette.text)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
            setLineSpacing(0f, 1.15f)
            setPadding(0, dp(4), 0, 0)
            parent.addView(this)
        }

    /** A small rounded label, for example "Update available". */
    protected fun badge(text: String, warn: Boolean = false): TextView = TextView(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTextColor(if (warn) palette.onAccent else palette.onTonal)
        background = rounded(if (warn) palette.accent else palette.tonal, dp(10).toFloat())
        setPadding(dp(8), dp(2), dp(8), dp(2))
    }

    enum class ButtonStyle { FILLED, TONAL, TEXT }

    protected fun button(label: String, style: ButtonStyle = ButtonStyle.TONAL, onClick: () -> Unit): Button =
        Button(this, null, 0, android.R.style.Widget_DeviceDefault_Button_Borderless).apply {
            text = label
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            minHeight = dp(40)
            minimumHeight = dp(40)
            setPadding(dp(16), 0, dp(16), 0)
            val (bg, fg) = when (style) {
                ButtonStyle.FILLED -> palette.accent to palette.onAccent
                ButtonStyle.TONAL -> palette.tonal to palette.onTonal
                ButtonStyle.TEXT -> 0 to palette.accent
            }
            setTextColor(fg)
            val ripple = ColorStateList.valueOf((fg and 0x00FFFFFF) or 0x33000000)
            background = RippleDrawable(ripple, if (bg == 0) null else rounded(bg, dp(20).toFloat()), rounded(0xFF000000.toInt(), dp(20).toFloat()))
            setOnClickListener { onClick() }
        }

    /** Buttons side by side, wrapping onto a second row when they don't fit. */
    protected fun buttonRow(parent: ViewGroup, vararg buttons: Button?): LinearLayout {
        val list = buttons.filterNotNull()
        val rows = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(10), 0, 0)
        }
        var row: LinearLayout? = null
        list.forEachIndexed { i, b ->
            if (i % 2 == 0) {
                row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                rows.addView(row)
            }
            row!!.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
                bottomMargin = dp(6)
            })
        }
        parent.addView(rows)
        return rows
    }

    /** A row with a title, a summary and a switch; the whole row toggles. */
    protected fun switchRow(parent: ViewGroup, title: String, summary: String?, checked: Boolean, onChange: (Switch, Boolean) -> Unit): Switch {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), dp(10), dp(4), dp(10))
            background = selectable()
        }
        val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        title(texts, title, 16f)
        if (summary != null) body(texts, summary, secondary = true)
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val switch = Switch(this).apply {
            isChecked = checked
            thumbTintList = checkedTint(palette.accent, if (palette.dark) 0xFFBDBDBD.toInt() else 0xFFF5F5F5.toInt())
            trackTintList = checkedTint(palette.accent, palette.textSecondary)
            setOnCheckedChangeListener { s, on -> onChange(s as Switch, on) }
            setPadding(dp(12), 0, 0, 0)
        }
        row.addView(switch)
        row.setOnClickListener { switch.toggle() }
        parent.addView(row)
        return switch
    }

    /** A tappable row with a title and a summary (a settings entry). */
    protected fun actionRow(parent: ViewGroup, title: String, summary: String?, onClick: () -> Unit): TextView {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(12), dp(4), dp(12))
            background = selectable()
            setOnClickListener { onClick() }
        }
        title(row, title, 16f)
        val sub = body(row, summary.orEmpty(), secondary = true)
        sub.visibility = if (summary.isNullOrEmpty()) View.GONE else View.VISIBLE
        parent.addView(row)
        return sub
    }

    protected fun textField(hint: String, value: String?, inputType: Int = InputType.TYPE_CLASS_TEXT): EditText = EditText(this).apply {
        this.hint = hint
        setText(value.orEmpty())
        this.inputType = inputType
        setSingleLine(true)
        setTextColor(palette.text)
        setHintTextColor(palette.textSecondary)
        backgroundTintList = ColorStateList.valueOf(palette.accent)
    }

    private fun checkedTint(on: Int, off: Int) = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
        intArrayOf(on, off),
    )

    protected fun rounded(color: Int, radius: Float): GradientDrawable = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius
    }

    private fun selectable(): Drawable? {
        val a = obtainStyledAttributes(intArrayOf(android.R.attr.selectableItemBackground))
        return try { a.getDrawable(0) } finally { a.recycle() }
    }

    // ------------------------------------------------------------ dialogs and helpers

    protected fun confirm(title: String, message: String, ok: String = "Continue", onCancel: (() -> Unit)? = null, onOk: () -> Unit) {
        AlertDialog.Builder(this).setTitle(title).setMessage(message)
            .setPositiveButton(ok) { _, _ -> onOk() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> onCancel?.invoke() }
            .setOnCancelListener { onCancel?.invoke() }
            .show()
    }

    protected fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    protected fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    /** Runs [block] on the main thread if this screen is still alive. */
    protected fun onUi(block: () -> Unit) = runOnUiThread { if (!isFinishing && !isDestroyed) block() }
}
