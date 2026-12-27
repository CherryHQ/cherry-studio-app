package expo.modules.filemedia

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Rect
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import org.json.JSONObject
import java.io.File
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

internal object MediaRenderer {
    private fun file(uri: String): File {
        val parsed = Uri.parse(uri)
        require(parsed.scheme == "file")
        return File(requireNotNull(parsed.path))
    }

    fun videoInfo(uri: String): Map<String, Double> {
        val reader = MediaMetadataRetriever()
        try {
            reader.setDataSource(file(uri).path)
            fun value(key: Int) = requireNotNull(reader.extractMetadata(key)).toDouble()
            val width = value(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
            val height = value(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
            val rotation = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val swapped = rotation % 180 != 0
            return mapOf(
                "width" to if (swapped) height else width,
                "height" to if (swapped) width else height,
                "hasAudio" to if (reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes") 1.0 else 0.0,
                "duration" to value(MediaMetadataRetriever.METADATA_KEY_DURATION) / 1000.0
            )
        } finally { reader.release() }
    }

    private fun rect(input: JSONObject, w: Int, h: Int): Rect {
        val x = input.getDouble("x")
        val y = input.getDouble("y")
        val width = input.getDouble("width")
        val height = input.getDouble("height")
        require(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1)
        return Rect(floor(x * w).toInt(), floor(y * h).toInt(), ceil((x + width) * w).toInt(), ceil((y + height) * h).toInt())
    }

    private fun load(path: File, job: JSONObject): Bitmap {
        val edge = job.getInt("edge")
        require(edge in 16..4096)
        if (job.has("seconds")) {
            val reader = MediaMetadataRetriever()
            try {
                reader.setDataSource(path.path)
                val time = job.getDouble("seconds")
                require(time >= 0 && time * 1000 < requireNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong())
                val us = (time * 1000000).toLong()
                val mode = MediaMetadataRetriever.OPTION_CLOSEST
                if (Build.VERSION.SDK_INT >= 27) return requireNotNull(reader.getScaledFrameAtTime(us, mode, edge, edge))
                return requireNotNull(reader.getFrameAtTime(us, mode))
            } finally { reader.release() }
        }
        if (Build.VERSION.SDK_INT >= 28) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(path)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val scale = minOf(1.0, edge.toDouble() / max(info.size.width, info.size.height))
                decoder.setTargetSize(max(1, (info.size.width * scale).roundToInt()), max(1, (info.size.height * scale).roundToInt()))
            }
        }
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path.path, options)
        require(options.outWidth > 0 && options.outHeight > 0)
        options.inJustDecodeBounds = false
        options.inSampleSize = 1
        while (max(options.outWidth, options.outHeight) / options.inSampleSize > edge) options.inSampleSize *= 2
        return requireNotNull(BitmapFactory.decodeFile(path.path, options))
    }

    fun render(input: String, output: String) {
        val job = JSONObject(input)
        val sources = job.getJSONArray("sources")
        val horizontal = job.getBoolean("horizontal")
        val images = mutableListOf<Bitmap>()
        val jpeg = job.getString("format") == "jpg"
        var width = 0
        var height = 0
        require(sources.length() in 1..12)
        try {
            for (i in 0 until sources.length()) {
                var image = load(file(sources.getString(i)), job)
                val crop = job.optJSONObject("crop")
                if (crop != null) {
                    val r = rect(crop, image.width, image.height)
                    val part = Bitmap.createBitmap(image, r.left, r.top, r.width(), r.height())
                    if (part !== image) image.recycle()
                    image = part
                }
                images.add(image)
                width = if (horizontal) width + image.width else max(width, image.width)
                height = if (horizontal) max(height, image.height) else height + image.height
                require(width.toLong() * height <= 16000000 && max(width, height) <= 16384)
            }
            val result = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            try {
                val canvas = Canvas(result)
                if (jpeg) canvas.drawColor(Color.WHITE)
                var x = 0f
                var y = 0f
                for (image in images) {
                    canvas.drawBitmap(image, x, y, null)
                    if (horizontal) x += image.width else y += image.height
                }
                val paint = Paint().apply { color = Color.BLACK }
                val masks = job.getJSONArray("masks")
                for (i in 0 until masks.length()) canvas.drawRect(rect(masks.getJSONObject(i), width, height), paint)
                if (job.has("watermark")) {
                    val text = job.getString("watermark")
                    paint.textSize = (width.toFloat() / (text.length + 2)).coerceIn(8f, 36f)
                    paint.isFakeBoldText = true
                    canvas.drawRect(0f, height - paint.textSize * 1.5f, paint.measureText(text) + 8, height.toFloat(), paint)
                    paint.color = Color.WHITE
                    paint.isAntiAlias = true
                    canvas.drawText(text, 4f, height - paint.descent() - 2, paint)
                }
                val format = if (jpeg) Bitmap.CompressFormat.JPEG else Bitmap.CompressFormat.PNG
                file(output).outputStream().use { require(result.compress(format, (job.getDouble("quality") * 100).roundToInt(), it)) }
            } finally { result.recycle() }
        } finally { images.forEach { it.recycle() } }
    }
}
