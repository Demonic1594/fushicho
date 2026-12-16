// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A dialog drawn with the manager's own components (rounded raised surface, title, scrolling
 * body, buttons that wrap at large font sizes), in place of AlertDialog's theme-dependent look.
 * Every button dismisses the dialog, then runs its action. Back or a tap outside cancels it and
 * runs [onCancel].
 */
class DesignDialog(private val activity: Activity, private val ui: Design) {
    private var title: String? = null
    private var icon: Icon? = null
    private var iconTone: CardTone = CardTone.SECONDARY
    private var message: CharSequence? = null
    private var view: View? = null
    private var items: List<Pair<String, String?>>? = null
    private var onItem: ((Int) -> Unit)? = null
    private var selected = -1
    private class DialogButton(val label: String, val style: ButtonStyle, val keepOpenUnless: (() -> Boolean)?, val action: () -> Unit)

    private val buttons = ArrayList<DialogButton>()
    private var cancel: (() -> Unit)? = null
    private var dismiss: (() -> Unit)? = null

    fun title(text: String) = apply { title = text }
    fun icon(icon: Icon, tone: CardTone = CardTone.SECONDARY) = apply { this.icon = icon; iconTone = tone }
    fun message(text: CharSequence) = apply { message = text }
    fun view(v: View) = apply { view = v }

    /** A list of choices (label and optional second line); picking one dismisses the dialog. */
    fun items(labels: List<Pair<String, String?>>, onPick: (Int) -> Unit) = apply {
        items = labels
        onItem = onPick
    }

    /** Like [items], with [current] marked as the chosen one. */
    fun choices(labels: List<String>, current: Int, onPick: (Int) -> Unit) = apply {
        items = labels.map { it to null }
        selected = current
        onItem = onPick
    }

    /** Buttons appear in the order added; put the main one last (it ends up at the end of the row). */
    fun button(label: String, style: ButtonStyle = ButtonStyle.TEXT, action: () -> Unit = {}) = apply {
        buttons += DialogButton(label, style, null, action)
    }

    /**
     * A button that runs [check] first and closes the dialog only when it returns true, for input
     * that has to be valid before the dialog may close (it shows its own error otherwise).
     */
    fun checkedButton(label: String, style: ButtonStyle = ButtonStyle.PRIMARY, check: () -> Boolean) = apply {
        buttons += DialogButton(label, style, check) {}
    }

    fun onCancel(action: () -> Unit) = apply { cancel = action }
    fun onDismiss(action: () -> Unit) = apply { dismiss = action }

    fun show(): Dialog {
        val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_Dialog_NoActionBar)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val metrics = activity.resources.displayMetrics
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = ui.shape(ui.c.surfaceHigh, Radius.XL)
            setPadding(0, ui.dp(Space.XL), 0, ui.dp(Space.L))
        }
        val side = ui.dp(Space.XL)
        icon?.let {
            val badge = ui.iconBadge(it, ui.container(iconTone), ui.onContainer(iconTone), 48, 26)
            root.addView(badge, LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = ui.dp(Space.L)
            })
        }
        title?.let {
            val t = ui.text(it, Type.HEADLINE, ui.c.onSurface).apply {
                setPadding(side, 0, side, ui.dp(Space.M))
                isAccessibilityHeading = true
                if (icon != null) gravity = Gravity.CENTER_HORIZONTAL
            }
            root.addView(t)
        }
        val body = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }
        message?.let {
            body.addView(ui.text(it, Type.BODY, ui.c.onSurfaceVariant).apply {
                setPadding(side, 0, side, ui.dp(Space.S))
                setTextIsSelectable(false)
            })
        }
        view?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            body.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginStart = side
                marginEnd = side
            })
        }
        items?.let { list -> addItems(body, list, dialog) }
        val scroll = MaxHeightScrollView(activity, (metrics.heightPixels * 0.62f).toInt()).apply {
            isVerticalFadingEdgeEnabled = true
            addView(body)
        }
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        if (buttons.isNotEmpty()) {
            val row = FlowLayout(activity, ui.dp(Space.S), alignEnd = true).apply {
                setPadding(side - ui.dp(Space.S), ui.dp(Space.M), side - ui.dp(Space.S), 0)
            }
            for (b in buttons) {
                row.addView(ui.button(b.label, b.style) {
                    val check = b.keepOpenUnless
                    if (check != null) {
                        if (check()) dialog.dismiss()
                    } else {
                        dialog.dismiss()
                        b.action()
                    }
                })
            }
            root.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        dialog.setContentView(root)
        dialog.setCanceledOnTouchOutside(true)
        dialog.setOnCancelListener { cancel?.invoke() }
        dialog.setOnDismissListener { dismiss?.invoke() }
        dialog.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            val width = minOf(metrics.widthPixels - ui.dp(48), ui.dp(560))
            setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        if (!activity.isFinishing && !activity.isDestroyed) {
            dialog.show()
            if (Motion.enabled()) {
                root.alpha = 0f
                root.scaleX = 0.94f
                root.scaleY = 0.94f
                root.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(Motion.SHORT).start()
            }
        }
        return dialog
    }

    private fun addItems(body: LinearLayout, list: List<Pair<String, String?>>, dialog: Dialog) {
        list.forEachIndexed { i, (label, sub) ->
            val chosen = i == selected
            val trailing: View? = if (selected >= 0) {
                if (chosen) ui.icon(Icon.CHECK, ui.c.primary, 22) else View(activity).apply {
                    layoutParams = LinearLayout.LayoutParams(ui.dp(22), ui.dp(22))
                }
            } else null
            val r = ui.row(body, null, label, sub, trailing) {
                dialog.dismiss()
                onItem?.invoke(i)
            }
            r.view.setPadding(ui.dp(Space.XL), ui.dp(Space.M), ui.dp(Space.XL), ui.dp(Space.M))
            r.view.background = ui.ripple(if (chosen) ui.shape(ui.c.secondaryContainer, 0) else null, 0)
            if (chosen) {
                r.title.setTextColor(ui.c.onSecondaryContainer)
                r.view.isSelected = true
            }
            r.view.contentDescription = label + (sub?.let { ", $it" } ?: "") + if (chosen) ", selected" else ""
        }
    }

    companion object {
        /** A monospace, selectable text block for dialogs (license, logs). */
        fun mono(ui: Design, text: String): TextView = ui.text(text, Type.MONO, ui.c.onSurfaceVariant).apply {
            setTextIsSelectable(true)
        }
    }
}
