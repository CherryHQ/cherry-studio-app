package expo.modules.phonecontrol

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import androidx.core.graphics.PathParser
import org.json.JSONArray
import org.json.JSONObject

/** Rasterize the shared Cherry avatar frame once at overlay resolution. */
internal fun phoneAvatar(frame: String, size: Int): Bitmap {
  val data = JSONObject(frame)
  val box = data.getJSONArray("viewBox")
  val width = box.getDouble(2).toFloat()
  val height = box.getDouble(3).toFloat()
  val scale = size / maxOf(width, height)
  val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  Canvas(bitmap).apply {
    translate((size - width * scale) / 2, (size - height * scale) / 2)
    scale(scale, scale)
    translate(-box.getDouble(0).toFloat(), -box.getDouble(1).toFloat())
    save()
    transform(data.optJSONObject("transform"))
    drawLayers(data.getJSONArray("face"))
    restore()
    drawLayers(data.getJSONArray("decorations"))
  }
  return bitmap
}

private fun JSONObject.number(key: String, default: Double = 0.0) = optDouble(key, default).toFloat()

private fun Canvas.transform(t: JSONObject?) {
  if (t == null) return
  val x = t.number("pivotX")
  val y = t.number("pivotY")
  translate(x + t.number("tx"), y + t.number("ty"))
  rotate(t.number("rotate"))
  scale(t.number("sx", 1.0), t.number("sy", 1.0))
  translate(-x, -y)
}

private fun Canvas.drawLayers(layers: JSONArray) {
  val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  for (i in 0 until layers.length()) {
    val shape = layers.getJSONObject(i)
    val style = shape.getJSONObject("style")
    val opacity = style.number("opacity", 1.0)
    if (opacity <= 0) continue
    val path = with(shape) {
      when (getString("tag")) {
        "path" -> PathParser.createPathFromPathData(getString("d"))
        "circle" -> Path().apply { addCircle(number("cx"), number("cy"), number("r"), Path.Direction.CW) }
        "ellipse" -> Path().apply {
          val x = number("cx")
          val y = number("cy")
          val rx = number("rx")
          val ry = number("ry")
          addOval(x - rx, y - ry, x + rx, y + ry, Path.Direction.CW)
        }
        "rect" -> Path().apply {
          val x = number("x")
          val y = number("y")
          addRoundRect(x, y, x + number("width"), y + number("height"), number("rx"), number("rx"), Path.Direction.CW)
        }
        "line" -> Path().apply {
          moveTo(number("x1"), number("y1"))
          lineTo(number("x2"), number("y2"))
        }
        else -> null
      }
    } ?: continue
    save()
    transform(shape.optJSONObject("transform"))
    paint.strokeWidth = style.number("strokeWidth", 1.0)
    paint.strokeCap = when (style.optString("strokeLinecap")) {
      "round" -> Paint.Cap.ROUND
      "square" -> Paint.Cap.SQUARE
      else -> Paint.Cap.BUTT
    }
    for (key in listOf("fill", "stroke")) {
      val color = style.optString(key)
      if (!color.startsWith("#")) continue
      paint.style = if (key == "fill") Paint.Style.FILL else Paint.Style.STROKE
      paint.color = Color.parseColor(color)
      paint.alpha = (paint.alpha * opacity).toInt().coerceIn(0, 255)
      drawPath(path, paint)
    }
    restore()
  }
}
