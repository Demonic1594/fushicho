// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Shader
import android.graphics.drawable.Drawable
import dev.fushicho.manager.core.PathOp
import dev.fushicho.manager.core.SvgPath

/**
 * The manager's icons: simple line drawings on a 24×24 grid, drawn by [IconDrawable] with round
 * caps and joins. Each is [path] (SVG path data, see [SvgPath]) plus optional [circles] given as
 * centre x, centre y and radius triples.
 */
enum class Icon(val path: String, val circles: FloatArray = FloatArray(0)) {
    HOME("M4 10.5 L12 4 L20 10.5 M6 9 V20 H18 V9 M10 20 V14.5 H14 V20"),
    PLUGINS("M9 3 V7 M15 3 V7 M6 7 H18 V11 C18 14.3 15.3 17 12 17 C8.7 17 6 14.3 6 11 Z M12 17 V21"),
    LOGS("M6 3 H14 L18 7 V21 H6 Z M14 3 V7 H18 M9 12 H15 M9 16 H13"),
    SETTINGS("M4 7 H10.5 M15.5 7 H20 M4 17 H7.5 M12.5 17 H20", floatArrayOf(13f, 7f, 2.5f, 10f, 17f, 2.5f)),
    OPEN("M14 4 H20 V10 M20 4 L11 13 M18 14 V18.5 C18 19.3 17.3 20 16.5 20 H5.5 C4.7 20 4 19.3 4 18.5 V7.5 C4 6.7 4.7 6 5.5 6 H10"),
    UPDATE("M19.5 12 C19.5 16.1 16.1 19.5 12 19.5 C9.1 19.5 6.6 17.8 5.4 15.4 M4.5 12 C4.5 7.9 7.9 4.5 12 4.5 C14.9 4.5 17.4 6.2 18.6 8.6 M19 4 V8.6 H14.5 M5 20 V15.4 H9.5"),
    UNINSTALL("M7.5 3 H16.5 C17.3 3 18 3.7 18 4.5 V19.5 C18 20.3 17.3 21 16.5 21 H7.5 C6.7 21 6 20.3 6 19.5 V4.5 C6 3.7 6.7 3 7.5 3 Z M9.5 12 H14.5 M11 18 H13"),
    FOLDER("M3.5 7 C3.5 6.2 4.2 5.5 5 5.5 H9.5 L11.5 7.5 H19 C19.8 7.5 20.5 8.2 20.5 9 V17 C20.5 17.8 19.8 18.5 19 18.5 H5 C4.2 18.5 3.5 17.8 3.5 17 Z"),
    SHARE("M8.2 10.8 L15.8 6.7 M8.2 13.2 L15.8 17.3", floatArrayOf(18f, 5.5f, 2.5f, 6f, 12f, 2.5f, 18f, 18.5f, 2.5f)),
    COPY("M9 9 H19 V19 H9 Z M15 9 V5 H5 V15 H9"),
    DELETE("M4 7 H20 M9.5 7 V4.5 H14.5 V7 M6.5 7 L7.5 20 H16.5 L17.5 7 M10 11 V16 M14 11 V16"),
    CHECK("M5 12.5 L10 17 L19 7.5"),
    CROSS("M6.5 6.5 L17.5 17.5 M17.5 6.5 L6.5 17.5"),
    CLOCK("M12 7.5 V12 L15 14", floatArrayOf(12f, 12f, 8f)),
    SKIP("M6 7 L11 12 L6 17 M13 7 L18 12 L13 17"),
    PENDING("", floatArrayOf(12f, 12f, 5f)),
    WARNING("M12 4 L21 19.5 H3 Z M12 10 V14 M12 17 V17.1"),
    INFO("M12 11 V16.5 M12 7.9 V8", floatArrayOf(12f, 12f, 9f)),
    BACK("M19 12 H5 M11 6 L5 12 L11 18"),
    CLOSE("M6.5 6.5 L17.5 17.5 M17.5 6.5 L6.5 17.5"),
    CHEVRON_RIGHT("M9.5 6 L15.5 12 L9.5 18"),
    CHEVRON_DOWN("M6 9.5 L12 15.5 L18 9.5"),
    CHEVRON_UP("M6 14.5 L12 8.5 L18 14.5"),
    ADD("M12 5 V19 M5 12 H19"),
    HELP("M9.5 9.5 C9.5 8.1 10.6 7 12 7 C13.4 7 14.5 8.1 14.5 9.5 C14.5 11.2 12 11.6 12 13.6 M12 16.9 V17", floatArrayOf(12f, 12f, 9f)),
    SHIELD("M12 3 L19 6 V11 C19 15.5 16 19 12 21 C8 19 5 15.5 5 11 V6 Z M9 12 L11 14 L15 10"),
    THEME("M12 4 V20", floatArrayOf(12f, 12f, 8f)),
    DOWNLOAD("M12 4 V15 M7 10 L12 15 L17 10 M5 20 H19"),
    TERMINAL("M4 5 H20 V19 H4 Z M7.5 9 L10.5 12 L7.5 15 M12.5 15 H16.5"),
    BELL("M6 16 V11 C6 7.7 8.7 5 12 5 C15.3 5 18 7.7 18 11 V16 L19.5 18 H4.5 Z M10 20.5 C10.5 21 11.2 21.3 12 21.3 C12.8 21.3 13.5 21 14 20.5"),
    BATTERY("M8 5 H16 V21 H8 Z M10 3 H14 M12.5 9 L10.5 13 H13.5 L11.5 17"),
    FILE("M6 3 H14 L18 7 V21 H6 Z M14 3 V7 H18"),
    CODE("M9 8 L5 12 L9 16 M15 8 L19 12 L15 16"),
    KEY("M12 12 H20.5 M17.5 12 V15.5 M20.5 12 V14.5", floatArrayOf(8f, 12f, 4f)),
    ;

    /** Parsed once. */
    val ops: List<PathOp> by lazy { if (path.isEmpty()) emptyList() else SvgPath.parse(path) }
}

/** Builds an android [Path] from [ops], scaled by [scale] and moved by ([dx], [dy]). */
internal fun Path.addOps(ops: List<PathOp>, scale: Float = 1f, dx: Float = 0f, dy: Float = 0f) {
    for (op in ops) when (op) {
        is PathOp.MoveTo -> moveTo(dx + op.x * scale, dy + op.y * scale)
        is PathOp.LineTo -> lineTo(dx + op.x * scale, dy + op.y * scale)
        is PathOp.CubicTo -> cubicTo(dx + op.x1 * scale, dy + op.y1 * scale, dx + op.x2 * scale, dy + op.y2 * scale,
            dx + op.x * scale, dy + op.y * scale)
        PathOp.Close -> close()
    }
}

/** Draws one [Icon] in [color], scaled to the drawable's bounds; [sizePx] is its intrinsic size. */
class IconDrawable(val icon: Icon, color: Int, private val sizePx: Int) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        this.color = color
    }
    private val path = Path()
    private var builtFor = -1f

    var color: Int
        get() = paint.color
        set(value) {
            paint.color = value
            invalidateSelf()
        }

    override fun draw(canvas: Canvas) {
        val b = bounds
        val side = minOf(b.width(), b.height()).toFloat()
        if (side <= 0f) return
        val scale = side / 24f
        val dx = b.left + (b.width() - side) / 2f
        val dy = b.top + (b.height() - side) / 2f
        if (builtFor != scale) {
            path.reset()
            path.addOps(icon.ops, scale, 0f, 0f)
            val c = icon.circles
            var i = 0
            while (i + 2 < c.size) {
                path.addCircle(c[i] * scale, c[i + 1] * scale, c[i + 2] * scale, Path.Direction.CW)
                i += 3
            }
            builtFor = scale
        }
        paint.strokeWidth = 1.8f * scale
        canvas.save()
        canvas.translate(dx, dy)
        canvas.drawPath(path, paint)
        canvas.restore()
    }

    override fun getIntrinsicWidth() = sizePx
    override fun getIntrinsicHeight() = sizePx
    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        invalidateSelf()
    }
    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }
    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}

/**
 * Fushicho's mark, the phoenix of docs/assets/logo.svg (128×128 grid), filled with its fire
 * gradient (red at the tail, orange, gold at the crest).
 */
class PhoenixDrawable(private val sizePx: Int) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val paths = ArrayList<Path>()
    private var builtFor = -1f

    override fun draw(canvas: Canvas) {
        val b = bounds
        val side = minOf(b.width(), b.height()).toFloat()
        if (side <= 0f) return
        val scale = side / 128f
        if (builtFor != scale) {
            paths.clear()
            for ((i, part) in PhoenixShape.PARTS.withIndex()) {
                val p = Path()
                p.addOps(SvgPath.parse(part), scale)
                if (i == PhoenixShape.HEAD) {
                    // The eye is a hole in the head (fill-rule evenodd in the SVG).
                    p.fillType = Path.FillType.EVEN_ODD
                    p.addCircle(70f * scale, 23.7f * scale, 2.2f * scale, Path.Direction.CW)
                }
                paths += p
            }
            paint.shader = LinearGradient(0f, 126f * scale, 0f, 4f * scale,
                intArrayOf(0xFFDC2626.toInt(), 0xFFF97316.toInt(), 0xFFFBBF24.toInt()), floatArrayOf(0f, 0.5f, 1f), Shader.TileMode.CLAMP)
            builtFor = scale
        }
        canvas.save()
        canvas.translate(b.left + (b.width() - side) / 2f, b.top + (b.height() - side) / 2f)
        for (p in paths) canvas.drawPath(p, paint)
        canvas.restore()
    }

    override fun getIntrinsicWidth() = sizePx
    override fun getIntrinsicHeight() = sizePx
    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        invalidateSelf()
    }
    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }
    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT

}

/** The shapes of Fushicho's mark (docs/assets/logo.svg): two wings, body, head, crest, tail. */
object PhoenixShape {
    const val HEAD = 3
    val PARTS = listOf(
        "M58 56 C50 38 40 20 26 4 C30 16 33 25 38 32 C28 26 17 22 5 22 C15 30 24 38 33 44 C23 44 13 46 2 52 C20 64 40 72 58 72 Z",
        "M70 56 C78 38 88 20 102 4 C98 16 95 25 90 32 C100 26 111 22 123 22 C113 30 104 38 95 44 C105 44 115 46 126 52 C108 64 88 72 70 72 Z",
        "M64 30 C70 30 72 38 71 46 C75 58 74 76 64 96 C54 76 53 58 57 46 C56 38 58 30 64 30 Z",
        "M58 30 C56 21 62 15 69 16 C73 17 76 20 77 23 L89 28 L76 30 C73 34 65 36 58 30 Z",
        "M61 19 C58 12 52 8 44 6 C50 10 53 15 55 20 C50 18 45 18 40 20 C46 22 52 24 58 25 Z",
        "M61 82 C58 98 46 110 34 122 C46 118 54 112 59 104 C58 112 60 118 64 126 C68 118 70 112 69 104 C74 112 82 118 94 122 C82 110 70 98 67 82 Z",
    )
}
