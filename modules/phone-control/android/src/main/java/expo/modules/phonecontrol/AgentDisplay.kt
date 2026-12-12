package expo.modules.phonecontrol

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.nio.ByteBuffer

internal class AgentDisplay(
  val owner: IPhoneControlShell,
  val width: Int,
  val height: Int,
  private val displayGeneration: Long,
) {
  private data class Frame(val bitmap: Bitmap, val frameTimeMs: Long, val sequence: Long, val displayGeneration: Long)

  private val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
  private val thread = HandlerThread("cherry-agent-display").apply { start() }
  private val handler = Handler(thread.looper)
  private val lock = Any()
  private val frameUpdates = MutableStateFlow(0L)
  private var latest: Frame? = null
  private var sequence = 0L
  private var earliestFrameTimeMs = 0L
  private var closed = false
  private var packedPixels: ByteBuffer? = null
  private var scratch: Bitmap? = null
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private var lastReadAt = 0L
  private var frameTimeMs = 0L
  private val readLatest = Runnable(::readLatestImage)

  var id: Int = android.view.Display.INVALID_DISPLAY
    private set
  var independentFocus = false
    private set
  var imeIsolation = false
    private set

  init {
    // Timestamp notifications on the same clock as actions and window changes. Image.timestamp
    // is producer-specific, and the throttled copy below may run after a later action.
    reader.setOnImageAvailableListener({
      frameTimeMs = SystemClock.elapsedRealtime()
      if (!handler.hasCallbacks(readLatest)) {
        handler.postAtTime(readLatest, maxOf(SystemClock.uptimeMillis(), lastReadAt + FRAME_INTERVAL_MS))
      }
    }, handler)
  }

  fun create(dpi: Int, trusted: Boolean): Boolean {
    id = owner.createDisplay(reader.surface, width, height, dpi, trusted)
    if (id <= android.view.Display.DEFAULT_DISPLAY) return false
    val caps = owner.getCapabilities()
    independentFocus = caps.getBoolean("independentFocus")
    imeIsolation = caps.getBoolean("imeIsolation")
    return true
  }

  private fun readLatestImage() {
    lastReadAt = SystemClock.uptimeMillis()
    val arrivedAt = frameTimeMs
    val bitmap = runCatching {
      synchronized(reader) { reader.acquireLatestImage() }?.use(::copyFrame)
    }.getOrNull() ?: return

    synchronized(lock) {
      if (closed || arrivedAt < earliestFrameTimeMs) {
        bitmap.recycle()
        return
      }
      latest?.bitmap?.recycle()
      val frame = Frame(bitmap, arrivedAt, ++sequence, displayGeneration)
      latest = frame
      frameUpdates.value = frame.sequence
    }
  }

  private fun copyFrame(image: Image): Bitmap? {
    val plane = image.planes.firstOrNull() ?: return null
    if (plane.pixelStride != 4 || image.width != width || image.height != height) return null
    val rowBytes = width * plane.pixelStride
    val source = plane.buffer.duplicate().apply { rewind() }
    if (source.limit() < (height - 1) * plane.rowStride + rowBytes) return null
    val pixels = if (plane.rowStride == rowBytes) source else {
      val packed = packedPixels ?: ByteBuffer.allocateDirect(rowBytes * height).also { packedPixels = it }
      packed.clear()
      for (row in 0 until height) {
        val offset = row * plane.rowStride
        source.limit(offset + rowBytes)
        source.position(offset)
        packed.put(source)
      }
      packed.flip()
      packed
    }
    val bitmap = scratch ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { scratch = it }
    bitmap.copyPixelsFromBuffer(pixels)
    if (isBlankFrame(bitmap)) {
      invalidate()
      return null
    }
    val cachedWidth = width.coerceAtMost(960)
    val cachedHeight = (height.toLong() * cachedWidth / width).toInt().coerceAtLeast(1)
    val cached = Bitmap.createBitmap(cachedWidth, cachedHeight, Bitmap.Config.ARGB_8888)
    Canvas(cached).drawBitmap(bitmap, null, Rect(0, 0, cachedWidth, cachedHeight), paint)
    return cached
  }

  private fun isBlankFrame(bitmap: Bitmap): Boolean {
    for (row in 1..8) {
      for (column in 1..8) {
        val color = bitmap.getPixel(column * bitmap.width / 9, row * bitmap.height / 9)
        if (Color.alpha(color) > 8 && maxOf(Color.red(color), Color.green(color), Color.blue(color)) > 8) return false
      }
    }
    return true
  }

  fun invalidate() {
    synchronized(lock) {
      earliestFrameTimeMs = SystemClock.elapsedRealtime() + 1
      latest?.bitmap?.recycle()
      latest = null
    }
  }

  // A pre-action buffer can still be queued with its notification pending on the reader thread.
  // Already acquired images retain their earlier callback time even if the copy is in flight.
  fun discardPendingImages() {
    synchronized(reader) { reader.acquireLatestImage()?.close() }
  }

  suspend fun capture(requireFreshAfterMs: Long? = null, minimumFrameTimeMs: Long = 0): PhoneControlScreenshot? {
    val threshold = maxOf(requireFreshAfterMs ?: 0L, minimumFrameTimeMs)
    if (requireFreshAfterMs != null) {
      withTimeoutOrNull(500L) {
        frameUpdates.first {
          synchronized(lock) {
            closed || (latest?.frameTimeMs ?: 0L) >= threshold
          }
        }
      }
    }
    return withContext(Dispatchers.Default) {
      synchronized(lock) {
        latest?.takeIf {
          !closed && it.displayGeneration == displayGeneration && it.frameTimeMs >= threshold
        }?.let { encodePhoneControlJpeg(it.bitmap) }
      }
    }
  }

  fun close() {
    synchronized(lock) {
      if (closed) return
      closed = true
      latest?.bitmap?.recycle()
      latest = null
      frameUpdates.value = ++sequence
    }
    handler.post {
      handler.removeCallbacks(readLatest)
      reader.setOnImageAvailableListener(null, null)
      reader.close()
      scratch?.recycle()
      scratch = null
      packedPixels = null
      thread.quitSafely()
    }
  }

  companion object {
    private const val FRAME_INTERVAL_MS = 42L
  }
}
