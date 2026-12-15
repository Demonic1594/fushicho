// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ScrollView
import kotlin.math.max
import kotlin.math.min

/**
 * Lays its children out left to right (right to left in RTL languages) and starts a new line when
 * the next one doesn't fit: button rows and chips that stay whole at large font sizes.
 * [alignEnd] puts each line at the end (dialog buttons).
 */
class FlowLayout(context: Context, private val gapPx: Int, private val alignEnd: Boolean = false) : ViewGroup(context) {

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val maxWidth = MeasureSpec.getSize(widthMeasureSpec) - paddingLeft - paddingRight
        val unbounded = MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED
        var x = 0
        var lineHeight = 0
        var height = 0
        var widest = 0
        for (i in 0 until childCount) {
            val child = getChildAt(i)
            if (child.visibility == GONE) continue
            child.measure(
                if (unbounded) MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
                else MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.AT_MOST),
                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
            )
            val w = child.measuredWidth
            if (x > 0 && !unbounded && x + gapPx + w > maxWidth) {
                height += lineHeight + gapPx
                x = 0
                lineHeight = 0
            }
            x += (if (x > 0) gapPx else 0) + w
            widest = max(widest, x)
            lineHeight = max(lineHeight, child.measuredHeight)
        }
        height += lineHeight
        val width = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.EXACTLY) MeasureSpec.getSize(widthMeasureSpec)
        else min(widest + paddingLeft + paddingRight, if (unbounded) Int.MAX_VALUE else MeasureSpec.getSize(widthMeasureSpec))
        setMeasuredDimension(width, resolveSize(height + paddingTop + paddingBottom, heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val maxWidth = r - l - paddingLeft - paddingRight
        val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
        // Collect lines first, so each line can be aligned.
        val lines = ArrayList<MutableList<View>>()
        var line = ArrayList<View>()
        var x = 0
        for (i in 0 until childCount) {
            val child = getChildAt(i)
            if (child.visibility == GONE) continue
            if (line.isNotEmpty() && x + gapPx + child.measuredWidth > maxWidth) {
                lines += line
                line = ArrayList()
                x = 0
            }
            x += (if (line.isNotEmpty()) gapPx else 0) + child.measuredWidth
            line += child
        }
        if (line.isNotEmpty()) lines += line
        var y = paddingTop
        for (row in lines) {
            val rowWidth = row.sumOf { it.measuredWidth } + gapPx * (row.size - 1)
            val rowHeight = row.maxOf { it.measuredHeight }
            val startOffset = if (alignEnd) maxWidth - rowWidth else 0
            var cursor = startOffset
            for (child in row) {
                val left = if (rtl) r - l - paddingRight - cursor - child.measuredWidth else paddingLeft + cursor
                val top = y + (rowHeight - child.measuredHeight) / 2
                child.layout(left, top, left + child.measuredWidth, top + child.measuredHeight)
                cursor += child.measuredWidth + gapPx
            }
            y += rowHeight + gapPx
        }
    }
}

/** A frame that is never wider than [maxWidthPx] and centres its child (content on tablets and in landscape). */
class MaxWidthFrame(context: Context, private val maxWidthPx: Int) : FrameLayout(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val size = MeasureSpec.getSize(widthMeasureSpec)
        val spec = if (size > maxWidthPx) MeasureSpec.makeMeasureSpec(maxWidthPx, MeasureSpec.getMode(widthMeasureSpec)) else widthMeasureSpec
        super.onMeasure(spec, heightMeasureSpec)
        if (size > maxWidthPx && MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.EXACTLY) {
            setMeasuredDimension(size, measuredHeight)
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val child = getChildAt(0) ?: return
        val w = min(child.measuredWidth, right - left)
        val x = (right - left - w) / 2
        child.layout(x, paddingTop, x + w, paddingTop + child.measuredHeight)
    }
}

/** A scroll view that grows with its content up to [maxHeightPx] (dialog bodies). */
class MaxHeightScrollView(context: Context, private val maxHeightPx: Int) : ScrollView(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val limit = when (MeasureSpec.getMode(heightMeasureSpec)) {
            MeasureSpec.UNSPECIFIED -> maxHeightPx
            else -> min(maxHeightPx, MeasureSpec.getSize(heightMeasureSpec))
        }
        super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST))
    }
}
