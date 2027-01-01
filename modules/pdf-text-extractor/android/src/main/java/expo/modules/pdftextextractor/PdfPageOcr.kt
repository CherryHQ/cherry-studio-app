package expo.modules.pdftextextractor

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.icu.util.ULocale
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.exception.CodedException
import java.io.Closeable
import java.io.File
import java.io.IOException
import kotlin.math.min
import kotlin.math.sqrt

internal class PdfExtractionCancelledException : CodedException(
    "PDF_EXTRACTION_CANCELLED", "PDF extraction cancelled", null
)

internal fun hasUsablePdfText(text: String): Boolean =
    text.any { !it.isWhitespace() && !it.isISOControl() && it != '\uFFFD' } &&
        !text.contains('\uFFFD')

internal val ANDROID_SUPPORTED_OCR_SCRIPTS = listOf("Latn", "Hans", "Hant", "Jpan")
internal val ANDROID_SUPPORTED_OCR_LANGUAGES = listOf("en", "zh-Hans", "zh-Hant", "ja")

internal fun resolveOcrScript(language: String?): String? =
    language?.takeIf { it.isNotBlank() }?.let {
        ULocale.addLikelySubtags(ULocale.forLanguageTag(it)).script
    }

/**
 * The bundled ML Kit recognizers cover Chinese, Japanese, and Latin scripts. Scripts outside
 * ML Kit v2 (such as Cyrillic or Greek) yield plausible garbage rather than an error, so they
 * skip on-device OCR.
 */
internal fun isPdfOcrLanguageSupported(language: String?): Boolean =
    resolveOcrScript(language)?.let { it in ANDROID_SUPPORTED_OCR_SCRIPTS } ?: true

internal fun androidOcrCapabilities(language: String?): Map<String, Any> = mapOf(
    "available" to true,
    "engine" to "mlkit-bundled",
    "supportedScripts" to ANDROID_SUPPORTED_OCR_SCRIPTS,
    "supportedLanguages" to ANDROID_SUPPORTED_OCR_LANGUAGES,
    "supportsLanguage" to isPdfOcrLanguageSupported(language),
    "supportsDocumentStructure" to false,
    "supportsAutoLanguageDetection" to false
)

internal data class PdfPageRecognition(val text: String, val unrecognized: Boolean = false)

/** One document owns the renderer and recognizer; only one bounded bitmap is alive at a time. */
internal class PdfPageOcr(file: File, private val language: String? = null) : Closeable {
    private val renderer: PdfRenderer
    private var recognizer: ImageTextRecognizer? = null

    init {
        val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        try {
            // PdfRenderer owns the descriptor after construction succeeds.
            renderer = PdfRenderer(descriptor)
        } catch (error: Exception) {
            descriptor.close()
            throw error
        }
    }

    fun read(pageIndex: Int, checkCancelled: () -> Unit): PdfPageRecognition {
        checkCancelled()
        val bitmap = renderer.openPage(pageIndex).use { page ->
            val width = page.width.toDouble()
            val height = page.height.toDouble()
            if (width <= 0 || height <= 0) throw IOException("Invalid PDF page dimensions")
            val scale = min(
                3.0, min(2560.0 / maxOf(width, height), sqrt(4_000_000.0 / (width * height)))
            )
            Bitmap.createBitmap(
                (width * scale).toInt().coerceAtLeast(1),
                (height * scale).toInt().coerceAtLeast(1),
                Bitmap.Config.ARGB_8888
            ).also { image ->
                try {
                    image.eraseColor(Color.WHITE)
                    page.render(image, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                } catch (error: Exception) {
                    image.recycle()
                    throw error
                }
            }
        }
        try {
            checkCancelled()
            if (!hasVisibleContent(bitmap)) return PdfPageRecognition("")
            val reader = recognizer ?: ImageTextRecognizer(language).also { recognizer = it }
            val text = reader.read(bitmap, checkCancelled)
            // A successful OCR call with no text may be a photograph, cover or scan noise.
            return if (hasUsablePdfText(text)) PdfPageRecognition(text)
                else PdfPageRecognition("", unrecognized = true)
        } finally {
            bitmap.recycle()
        }
    }

    private fun hasVisibleContent(bitmap: Bitmap): Boolean {
        val row = IntArray(bitmap.width)
        var ink = 0
        for (y in 0 until bitmap.height) {
            bitmap.getPixels(row, 0, bitmap.width, 0, y, bitmap.width, 1)
            for (pixel in row) {
                if (minOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel)) < 240) {
                    if (++ink >= 32) return true
                }
            }
        }
        return false
    }

    override fun close() {
        try {
            recognizer?.close()
        } finally {
            renderer.close()
        }
    }
}
