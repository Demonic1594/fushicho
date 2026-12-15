// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.LogsActivity
import dev.fushicho.manager.MainActivity
import dev.fushicho.manager.PluginsActivity
import dev.fushicho.manager.SettingsActivity
import dev.fushicho.manager.State
import dev.fushicho.manager.core.BaseTheme
import dev.fushicho.manager.core.ColorChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.ThemeChoice
import dev.fushicho.manager.core.Themes
import kotlin.math.max

/** The bottom bar's destinations. */
enum class Tab(val label: String, val icon: Icon, val screen: Class<out Activity>) {
    HOME("Home", Icon.HOME, MainActivity::class.java),
    PLUGINS("Plugins", Icon.PLUGINS, PluginsActivity::class.java),
    LOGS("Logs", Icon.LOGS, LogsActivity::class.java),
    SETTINGS("Settings", Icon.SETTINGS, SettingsActivity::class.java),
}

/** An icon button in the top bar. */
class TopAction(val icon: Icon, val label: String, val onClick: () -> Unit)

/**
 * Base of every manager screen: applies the chosen theme and colours, draws edge to edge (Android
 * 15 enforces it) with its own top bar and, on the four main screens, the bottom bar; keeps
 * content clear of the system bars, the display cutout and the keyboard; counts the screen as
 * visible for the background rules ([State.appVisible]).
 *
 * Navigation: Home ([MainActivity]) is the root. Another tab opens on top of Home, switching
 * between tabs replaces it, and Back (or Home) returns to Home. Help, Permissions, Patch options
 * and the log viewer open on top with a back arrow.
 */
abstract class ScreenActivity : Activity() {
    protected lateinit var ui: Design
        private set
    private var appliedTheme: ThemeChoice? = null
    private var appliedColors: ColorChoice? = null

    protected val settings by lazy { getSharedPreferences(ManagerKeys.PREFS, MODE_PRIVATE) }

    /** The bottom bar's tab this screen is, or null for a screen without the bottom bar. */
    protected open val tab: Tab? = null

    private var topBar: LinearLayout? = null
    private var titleView: TextView? = null
    private var actionsBox: LinearLayout? = null
    private var scroll: ScrollView? = null
    private var column: LinearLayout? = null
    private var bottom: View? = null
    private var bottomBase = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        val choice = themeChoice()
        appliedTheme = choice
        appliedColors = colorChoice()
        setTheme(themeStyle(Themes.base(choice, Build.VERSION.SDK_INT)))
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        ui = Design(this, Design.roles(this, isDark(), appliedColors!!))
        window.setBackgroundDrawable(ColorDrawable(ui.c.background))
        // Below Android 11 the window resizes for the keyboard; from 11 the IME inset is applied instead.
        @Suppress("DEPRECATION")
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        edgeToEdge()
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
        if ((appliedTheme != themeChoice() || appliedColors != colorChoice()) && canRecreate()) recreate()
    }

    /** False while recreating the screen would interrupt work (see MainActivity). */
    protected open fun canRecreate(): Boolean = true

    protected fun themeChoice(): ThemeChoice = ThemeChoice.fromKey(settings.getString(ManagerKeys.THEME, null))

    protected fun colorChoice(): ColorChoice = ColorChoice.fromKey(settings.getString(ManagerKeys.COLORS, null))

    private fun themeStyle(base: BaseTheme): Int = when (base) {
        BaseTheme.LIGHT -> android.R.style.Theme_DeviceDefault_Light_NoActionBar
        BaseTheme.DARK -> android.R.style.Theme_DeviceDefault_NoActionBar
        BaseTheme.DAY_NIGHT ->
            if (Build.VERSION.SDK_INT >= Themes.DAY_NIGHT_SDK) android.R.style.Theme_DeviceDefault_DayNight
            else android.R.style.Theme_DeviceDefault_Light_NoActionBar
    }

    protected fun systemNight(config: Configuration = resources.configuration): Boolean =
        (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    protected fun isDark(): Boolean = Themes.isDark(Themes.base(themeChoice(), Build.VERSION.SDK_INT), systemNight())

    // ------------------------------------------------------------ system bars

    /** Content goes behind transparent system bars; the screen pads itself (see [applyInsets]). */
    @Suppress("DEPRECATION")
    private fun edgeToEdge() {
        val light = !ui.c.dark
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT < 35) {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.decorView // makes sure the insets controller exists
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
            // Android 11 can drop an appearance set before the window is attached and use these
            // older flags instead (AndroidX sets both for the same reason); keep them in step.
            val legacy = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            window.decorView.systemUiVisibility = (window.decorView.systemUiVisibility and legacy.inv()) or (if (light) legacy else 0)
        } else {
            var flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            if (light) flags = flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            window.decorView.systemUiVisibility = flags
        }
    }

    /** System bars, display cutout and keyboard, as paddings. */
    @Suppress("DEPRECATION")
    private fun barInsets(insets: WindowInsets): Pair<Rect, Int> {
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            val ime = insets.getInsets(WindowInsets.Type.ime()).bottom
            return Rect(bars.left, bars.top, bars.right, bars.bottom) to ime
        }
        val cut = insets.displayCutout
        val r = Rect(
            max(insets.systemWindowInsetLeft, cut?.safeInsetLeft ?: 0),
            max(insets.systemWindowInsetTop, cut?.safeInsetTop ?: 0),
            max(insets.systemWindowInsetRight, cut?.safeInsetRight ?: 0),
            insets.stableInsetBottom,
        )
        // Before Android 11 the keyboard is part of the system window insets.
        return r to insets.systemWindowInsetBottom
    }

    // ------------------------------------------------------------ layout

    /**
     * Sets the screen up and returns its scrolling content column. [back] shows a back arrow
     * (Up = finish). [footer] is pinned under the content (for example a sheet's buttons).
     */
    protected fun setScreen(title: String, back: Boolean, actions: List<TopAction> = emptyList(), footer: View? = null): LinearLayout {
        this.title = title
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.c.background)
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = ui.dp(64)
            setPadding(ui.dp(if (back) Space.XS else Space.L + Space.XS), 0, ui.dp(Space.XS), 0)
        }
        if (back) bar.addView(ui.iconButton(Icon.BACK, "Back", ui.c.onSurface) { onUp() })
        val t = ui.text(title, Type.HEADLINE, ui.c.onSurface).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            isAccessibilityHeading = true
            setPadding(if (back) ui.dp(Space.XS) else 0, ui.dp(Space.S), 0, ui.dp(Space.S))
        }
        bar.addView(t, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val acts = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        actions.forEach { a -> acts.addView(ui.iconButton(a.icon, a.label, ui.c.onSurfaceVariant, a.onClick)) }
        bar.addView(acts)
        root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val content = contentColumn()
        val s = scroller(content)
        root.addView(s, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val below = footer ?: tab?.let { navBar(it) }
        if (below != null) root.addView(below, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        topBar = bar
        titleView = t
        actionsBox = acts
        scroll = s
        column = content
        bottom = below
        bottomBase = below?.paddingBottom ?: 0
        applyInsets(root)
        setContentView(root)
        // The top bar takes a raised colour once the content scrolls under it.
        s.setOnScrollChangeListener { _, _, y, _, _ -> bar.setBackgroundColor(if (y > 0) ui.c.surface else ui.c.background) }
        Motion.fadeIn(s, rise = ui.dpf(8f))
        return content
    }

    /** Replaces the top bar's action buttons. */
    protected fun setActions(actions: List<TopAction>) {
        val box = actionsBox ?: return
        box.removeAllViews()
        actions.forEach { a -> box.addView(ui.iconButton(a.icon, a.label, ui.c.onSurfaceVariant, a.onClick)) }
    }

    protected fun setScreenTitle(text: String) {
        title = text
        titleView?.text = text
    }

    /** A screen whose own header replaces the top bar (Home). */
    protected fun setHeaderlessScreen(): LinearLayout {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.c.background)
        }
        val content = contentColumn()
        val s = scroller(content)
        root.addView(s, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val below = tab?.let { navBar(it) }
        if (below != null) root.addView(below, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        scroll = s
        column = content
        bottom = below
        bottomBase = below?.paddingBottom ?: 0
        applyInsets(root)
        setContentView(root)
        Motion.fadeIn(s, rise = ui.dpf(8f))
        return content
    }

    private fun contentColumn() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(ui.dp(Space.L), ui.dp(Space.XS), ui.dp(Space.L), ui.dp(Space.XL))
    }

    private fun scroller(content: View): ScrollView {
        val frame = MaxWidthFrame(this, ui.dp(680))
        frame.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        return ScrollView(this).apply {
            isFillViewport = true
            addView(frame, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    private fun applyInsets(root: View) {
        val baseColumnBottom = ui.dp(Space.XL)
        root.setOnApplyWindowInsetsListener { v, insets ->
            val (bars, ime) = barInsets(insets)
            v.setPadding(bars.left, 0, bars.right, 0)
            val top = topBar
            if (top != null) top.setPadding(top.paddingLeft, bars.top, top.paddingRight, 0)
            else scroll?.setPadding(0, bars.top, 0, 0)
            val keyboard = ime > bars.bottom
            val b = bottom
            if (b != null) {
                // The bottom bar hides while typing; a sheet's footer rides on the keyboard.
                if (tab != null) b.visibility = if (keyboard) View.GONE else View.VISIBLE
                val pad = if (keyboard && tab == null) ime else if (keyboard) 0 else bars.bottom
                b.setPadding(b.paddingLeft, b.paddingTop, b.paddingRight, bottomBase + pad)
                column?.let { it.setPadding(it.paddingLeft, it.paddingTop, it.paddingRight, baseColumnBottom + if (keyboard && tab != null) ime else 0) }
            } else {
                column?.let { it.setPadding(it.paddingLeft, it.paddingTop, it.paddingRight, baseColumnBottom + max(bars.bottom, ime)) }
            }
            insets
        }
    }

    // ------------------------------------------------------------ bottom bar

    private fun navBar(current: Tab): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(ui.c.surfaceHigh)
            setPadding(ui.dp(Space.S), ui.dp(Space.M), ui.dp(Space.S), ui.dp(Space.M))
        }
        for (t in Tab.entries) {
            val selected = t == current
            val item = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                minimumHeight = ui.dp(56)
                isSelected = selected
                contentDescription = t.label + if (selected) ", current screen" else ""
                background = ui.ripple(null, Radius.LARGE)
                isClickable = true
                isFocusable = true
                setOnClickListener { openTab(t) }
            }
            val pill = FrameLayout(this).apply {
                background = if (selected) ui.shape(ui.c.secondaryContainer, Radius.FULL) else null
            }
            val iconColor = if (selected) ui.c.onSecondaryContainer else ui.c.onSurfaceVariant
            pill.addView(ui.icon(t.icon, iconColor, 24), FrameLayout.LayoutParams(ui.dp(24), ui.dp(24), Gravity.CENTER))
            item.addView(pill, LinearLayout.LayoutParams(ui.dp(64), ui.dp(32)))
            val label = ui.text(t.label, if (selected) Type.LABEL_SMALL else Type.CAPTION,
                if (selected) ui.c.onSurface else ui.c.onSurfaceVariant).apply {
                gravity = Gravity.CENTER
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                setPadding(0, ui.dp(Space.XS), 0, 0)
            }
            item.addView(label, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            bar.addView(item, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        return bar
    }

    /** Opens [target]: Home is always underneath, so going Home finishes this screen. */
    protected fun openTab(target: Tab) {
        val current = tab
        if (target == current) {
            scroll?.smoothScrollTo(0, 0)
            return
        }
        if (target == Tab.HOME) {
            finish()
            fade()
            return
        }
        startActivity(Intent(this, target.screen))
        fade()
        if (current != null && current != Tab.HOME) finish()
    }

    /** A cross-fade between tabs (the system's own transition for screens opened on top). */
    @Suppress("DEPRECATION") // overrideActivityTransition (34+) sets this screen's own transitions, not the next one's.
    protected fun fade() {
        overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
    }

    /** The back arrow. */
    protected open fun onUp() = finish()

    // ------------------------------------------------------------ helpers

    protected fun dialog(): DesignDialog = DesignDialog(this, ui)

    protected fun confirm(
        title: String,
        message: CharSequence,
        ok: String = "Continue",
        danger: Boolean = false,
        icon: Icon? = null,
        onCancel: (() -> Unit)? = null,
        onOk: () -> Unit,
    ) {
        val d = dialog().title(title).message(message)
        if (icon != null) d.icon(icon, if (danger) CardTone.ERROR else CardTone.SECONDARY)
        d.button("Cancel") { onCancel?.invoke() }
            .button(ok, if (danger) ButtonStyle.DANGER else ButtonStyle.PRIMARY, onOk)
            .onCancel { onCancel?.invoke() }
            .show()
    }

    protected fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    protected fun dp(v: Int) = ui.dp(v)

    /** Runs [block] on the main thread if this screen is still alive. */
    protected fun onUi(block: () -> Unit) = runOnUiThread { if (!isFinishing && !isDestroyed) block() }
}
