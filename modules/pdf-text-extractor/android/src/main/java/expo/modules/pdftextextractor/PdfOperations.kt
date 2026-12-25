package expo.modules.pdftextextractor

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.tom_roush.pdfbox.io.MemoryUsageSetting
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.graphics.image.JPEGFactory
import com.tom_roush.pdfbox.pdmodel.graphics.image.PDImageXObject
import org.json.JSONObject
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

internal object PdfOperations {
    private fun file(uri: String): File {
        val parsed = Uri.parse(uri)
        require(parsed.scheme == "file")
        return File(requireNotNull(parsed.path))
    }

    fun run(input: String, output: String, cache: File, load: (File) -> PDDocument, check: () -> Unit) {
        val job = JSONObject(input)
        val sources = job.getJSONArray("sources")
        val operation = job.getString("operation")
        val edge = job.getInt("edge")
        val quality = job.getDouble("quality").toFloat()
        require(sources.length() in 1..20 && edge in 256..4096 && quality in 0.1f..1f)
        val target = file(output)
        val documents = mutableListOf<PDDocument>()
        try {
            PDDocument(MemoryUsageSetting.setupMixed(16L shl 20, 128L shl 20).setTempDir(cache)).use { result ->
                for (i in 0 until sources.length()) {
                    check()
                    val source = sources.getJSONObject(i)
                    val path = file(source.getString("uri"))
                    if (operation == "images") {
                        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(path.path, options)
                        require(options.outWidth > 0 && options.outHeight > 0)
                        options.inJustDecodeBounds = false
                        while (max(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) > edge) {
                            options.inSampleSize = 2 * options.inSampleSize.coerceAtLeast(1)
                        }
                        addImage(result, requireNotNull(BitmapFactory.decodeFile(path.path, options)), quality)
                        continue
                    }
                    val doc = load(path)
                    documents.add(doc)
                    require(!doc.isEncrypted && doc.numberOfPages > 0)
                    val pages = source.optJSONArray("pages")
                    val count = pages?.length() ?: doc.numberOfPages
                    require(count in 1..100 && result.numberOfPages + count <= 100)
                    for (j in 0 until count) {
                        check()
                        val index = pages?.getInt(j)?.minus(1) ?: j
                        require(index in 0 until doc.numberOfPages)
                        val page = doc.getPage(index)
                        when (operation) {
                            "compose" -> result.importPage(page).also { it.resources = page.resources }
                            "extract_image" -> {
                                val resources = requireNotNull(page.resources)
                                val image = resources.xObjectNames.sortedBy { it.name }
                                    .mapNotNull { resources.getXObject(it) as? PDImageXObject }[job.getInt("image") - 1]
                                require(image.width > 0 && image.height > 0 && image.width <= 16000000 / image.height)
                                saveImage(requireNotNull(image.image), target)
                            }
                            "render", "compress" -> {
                                val bitmap = render(path, index, edge)
                                if (operation == "render") saveImage(bitmap, target)
                                else addImage(result, bitmap, quality)
                            }
                            else -> error("Unknown PDF operation")
                        }
                    }
                }
                check()
                if (operation != "extract_image" && operation != "render") {
                    require(result.numberOfPages > 0)
                    result.save(target)
                }
            }
        } finally {
            documents.forEach { it.close() }
        }
    }

    private fun render(file: File, index: Int, edge: Int): Bitmap {
        val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        val renderer = try { PdfRenderer(descriptor) } catch (error: Throwable) {
            descriptor.close()
            throw error
        }
        return renderer.use {
            it.openPage(index).use { page ->
                val scale = edge.toFloat() / max(page.width, page.height)
                val bitmap = Bitmap.createBitmap(max(1, (page.width * scale).roundToInt()),
                    max(1, (page.height * scale).roundToInt()), Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(Color.WHITE)
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bitmap
            }
        }
    }

    private fun saveImage(bitmap: Bitmap, target: File) {
        try {
            target.outputStream().use { require(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        } finally { bitmap.recycle() }
    }

    private fun addImage(doc: PDDocument, bitmap: Bitmap, quality: Float) {
        try {
            val width = bitmap.width.toFloat()
            val height = bitmap.height.toFloat()
            val page = PDPage(PDRectangle(width, height))
            doc.addPage(page)
            val image = JPEGFactory.createFromImage(doc, bitmap, quality)
            PDPageContentStream(doc, page).use { it.drawImage(image, 0f, 0f, width, height) }
        } finally { bitmap.recycle() }
    }
}
