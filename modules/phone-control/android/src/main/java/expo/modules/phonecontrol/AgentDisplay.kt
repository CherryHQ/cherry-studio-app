package expo.modules.phonecontrol

import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.view.Display
import android.view.Surface
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.lang.ref.WeakReference
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

internal class AgentDisplay(
  private val displayManager: DisplayManager,
  val owner: IPhoneControlShell,
  initialWidth: Int,
  initialHeight: Int,
  private val displayGeneration: Long,
) {
  internal interface PreviewListener {
    fun onFrame(bitmap: Bitmap?, logicalWidth: Int, logicalHeight: Int, redacted: Boolean)
  }

  private data class Frame(
    val previewBitmap: Bitmap,
    val logicalWidth: Int,
    val logicalHeight: Int,
    val lumaGrid: IntArray,
    val isBlack: Boolean,
    val frameTimeMs: Long,
    val sequence: Long,
    val displayGeneration: Long,
  )

  @Volatile var width: Int = initialWidth
    private set
  @Volatile var height: Int = initialHeight
    private set

  private val readerLock = Any()
  private var reader: ImageReader = ImageReader.newInstance(initialWidth, initialHeight, PixelFormat.RGBA_8888, 3)
  private val thread = HandlerThread("cherry-agent-display").apply { start() }
  private val handler = Handler(thread.looper)
  private val lock = Any()
  private val frameUpdates = MutableStateFlow(0L)
  private val previewListeners = CopyOnWriteArraySet<PreviewListener>()
  private val interactiveClients = AtomicInteger(0)
  private val expandedClients = AtomicInteger(0)
  private val captureWaiters = AtomicInteger(0)
  private val readScheduled = AtomicBoolean(false)

  @Volatile private var latest: Frame? = null
  private var sequence = 0L
  private var earliestFrameTimeMs = 0L
  private var lastProducerTimestampNs = Long.MIN_VALUE
  @Volatile private var redacted = false
  @Volatile private var closed = false
  internal val isRedacted: Boolean get() = redacted

  // Reused exclusively on the capture HandlerThread (zero per-frame full-res allocations).
  private var packedPixels: ByteBuffer? = null
  private var scratch: Bitmap? = null
  private var lastScratchGeometry: DisplayFrameGeometry? = null
  @Volatile private var lastScratchFrameTimeMs = 0L
  private var lastReadAt = 0L
  @Volatile private var frameTimeMs = 0L
  private val readLatest = Runnable {
    readScheduled.set(false)
    readLatestImage()
  }

  var id: Int = Display.INVALID_DISPLAY
    private set
  var independentFocus = false
    private set
  var imeIsolation = false
    private set

  init {
    attachReaderListener(reader)
  }

  private fun isHighResPreview(): Boolean = interactiveClients.get() > 0 || expandedClients.get() > 0

  private fun scheduleRead(delayTargetMs: Long) {
    if (closed) return
    if (readScheduled.compareAndSet(false, true)) {
      handler.postAtTime(readLatest, maxOf(SystemClock.uptimeMillis(), delayTargetMs))
    }
  }

  private fun attachReaderListener(target: ImageReader) {
    target.setOnImageAvailableListener({
      frameTimeMs = SystemClock.elapsedRealtime()
      val activeConsumers = previewListeners.isNotEmpty() || captureWaiters.get() > 0
      if (!activeConsumers) {
        // Zero idle CPU when nobody is previewing or awaiting a capture: drain stale queue quietly.
        scheduleRead(lastReadAt + IDLE_DRAIN_INTERVAL_MS)
        return@setOnImageAvailableListener
      }
      val interval = if (interactiveClients.get() > 0) {
        INTERACTIVE_FRAME_INTERVAL_MS
      } else if (expandedClients.get() > 0) {
        EXPANDED_FRAME_INTERVAL_MS
      } else {
        PREVIEW_FRAME_INTERVAL_MS
      }
      scheduleRead(lastReadAt + interval)
    }, handler)
  }

  fun create(dpi: Int, trusted: Boolean): Boolean {
    id = owner.createDisplay(reader.surface, width, height, dpi, trusted)
    if (id <= Display.DEFAULT_DISPLAY) return false
    val caps = owner.getCapabilities()
    independentFocus = caps.getBoolean("independentFocus")
    imeIsolation = caps.getBoolean("imeIsolation")
    PhoneControlDisplayRegistry.register(this)
    return true
  }

  fun resize(newWidth: Int, newHeight: Int, dpi: Int): Boolean {
    if (closed || id <= Display.DEFAULT_DISPLAY || newWidth !in 1..4096 || newHeight !in 1..4096) return false
    val nextReader = ImageReader.newInstance(newWidth, newHeight, PixelFormat.RGBA_8888, 3)
    attachReaderListener(nextReader)
    val resized = runCatching { owner.resizeDisplay(id, nextReader.surface, newWidth, newHeight, dpi) }.getOrDefault(false)
    if (!resized) {
      nextReader.setOnImageAvailableListener(null, null)
      nextReader.close()
      return false
    }
    val oldReader = synchronized(readerLock) {
      val prev = reader
      reader = nextReader
      width = newWidth
      height = newHeight
      prev
    }
    handler.post {
      oldReader.setOnImageAvailableListener(null, null)
      oldReader.close()
      scratch?.recycle()
      scratch = null
      lastScratchGeometry = null
      packedPixels = null
    }
    invalidate(clearPreview = false)
    return true
  }

  fun addPreviewListener(listener: PreviewListener) {
    previewListeners.add(listener)
    val (bitmap, w, h, isRedacted) = synchronized(lock) {
      val current = latest
      Quad(
        if (redacted) null else current?.previewBitmap,
        current?.logicalWidth ?: logicalWidth(),
        current?.logicalHeight ?: logicalHeight(),
        redacted,
      )
    }
    listener.onFrame(bitmap, w, h, isRedacted)
    if (!closed) {
      handler.post {
        refreshPreviewFromScratch()
        readLatestImage()
      }
    }
  }

  fun removePreviewListener(listener: PreviewListener) {
    previewListeners.remove(listener)
  }

  fun setInteractiveClient(active: Boolean) {
    val wasHighRes = isHighResPreview()
    if (active) interactiveClients.incrementAndGet()
    else interactiveClients.updateAndGet { (it - 1).coerceAtLeast(0) }
    if (!wasHighRes && isHighResPreview() && !closed) {
      handler.post { refreshPreviewFromScratch() }
    }
  }

  fun setExpandedClient(active: Boolean) {
    val wasHighRes = isHighResPreview()
    if (active) expandedClients.incrementAndGet()
    else expandedClients.updateAndGet { (it - 1).coerceAtLeast(0) }
    if (!wasHighRes && isHighResPreview() && !closed) {
      handler.post { refreshPreviewFromScratch() }
    }
  }

  /** Immediately rescales the retained full-res scratch frame when preview quality upgrades on a static page. */
  private fun refreshPreviewFromScratch() {
    if (closed || redacted || previewListeners.isEmpty()) return
    val raw = scratch?.takeIf { !it.isRecycled } ?: return
    val scratchTime = lastScratchFrameTimeMs
    val geometry = lastScratchGeometry ?: currentGeometry()
    val shortSide = if (isHighResPreview()) INTERACTIVE_SHORT_SIDE else PREVIEW_SHORT_SIDE
    val targetMaxW = geometry.previewWidth(shortSide)
    val shouldUpgrade = synchronized(lock) {
      if (closed || redacted || latest == null || scratchTime < earliestFrameTimeMs) {
        false
      } else {
        (latest?.previewBitmap?.width ?: 0) in 1 until targetMaxW
      }
    }
    if (!shouldUpgrade) return
    val upgraded = uprightDisplayFrame(raw, geometry, maxWidth = targetMaxW)
    val grid = FrameMath.lumaGrid(upgraded)
    val isRedacted: Boolean
    synchronized(lock) {
      val prev = latest
      if (closed || redacted || prev == null || scratchTime < earliestFrameTimeMs) return
      val frame = Frame(
        previewBitmap = upgraded,
        logicalWidth = geometry.width,
        logicalHeight = geometry.height,
        lumaGrid = grid,
        isBlack = prev.isBlack,
        frameTimeMs = prev.frameTimeMs,
        sequence = ++sequence,
        displayGeneration = displayGeneration,
      )
      latest = frame
      isRedacted = redacted
    }
    notifyPreviewListeners(if (isRedacted) null else upgraded, geometry.width, geometry.height, isRedacted)
  }

  fun setRedacted(value: Boolean) {
    val snapshot = synchronized(lock) {
      if (redacted == value) return
      redacted = value
      if (value) lastScratchFrameTimeMs = 0L
      val current = latest
      Triple(
        if (value) null else current?.previewBitmap,
        current?.logicalWidth ?: logicalWidth(),
        current?.logicalHeight ?: logicalHeight(),
      )
    }
    notifyPreviewListeners(snapshot.first, snapshot.second, snapshot.third, value)
  }

  fun logicalSize(): Pair<Int, Int> {
    val g = currentGeometry()
    return g.width to g.height
  }

  fun latestLumaGrid(): IntArray? = synchronized(lock) { latest?.lumaGrid }

  private fun logicalWidth(): Int = currentGeometry().width
  private fun logicalHeight(): Int = currentGeometry().height

  private fun currentGeometry(): DisplayFrameGeometry {
    val rotation = runCatching { displayManager.getDisplay(id)?.rotation }.getOrNull() ?: Surface.ROTATION_0
    return DisplayFrameGeometry(width, height, rotation)
  }

  private fun readLatestImage() {
    if (closed) return
    lastReadAt = SystemClock.uptimeMillis()
    val arrivedAt = frameTimeMs
    val needsPixels = previewListeners.isNotEmpty() || captureWaiters.get() > 0
    val acquired = runCatching {
      synchronized(readerLock) {
        val image = reader.acquireLatestImage() ?: return@synchronized null
        if (!needsPixels || redacted) {
          image.close()
          return@synchronized null
        }
        image.use { img ->
          val ts = img.timestamp
          if (ts > 0L && ts == lastProducerTimestampNs && latest != null) return@use null
          lastProducerTimestampNs = ts
          copyFrame(img, arrivedAt)
        }
      }
    }.getOrNull() ?: return

    val (previewBitmap, geometry, grid, isBlack) = acquired
    val isRedacted: Boolean
    synchronized(lock) {
      if (closed || redacted || arrivedAt < earliestFrameTimeMs) return
      val frame = Frame(previewBitmap, geometry.width, geometry.height, grid, isBlack, arrivedAt, ++sequence, displayGeneration)
      latest = frame
      frameUpdates.value = frame.sequence
      isRedacted = redacted
    }
    notifyPreviewListeners(if (isRedacted) null else previewBitmap, geometry.width, geometry.height, isRedacted)
  }

  private data class CopiedFrame(
    val previewBitmap: Bitmap,
    val geometry: DisplayFrameGeometry,
    val lumaGrid: IntArray,
    val isBlack: Boolean,
  )

  private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)

  private fun copyFrame(image: Image, arrivedAt: Long): CopiedFrame? {
    val plane = image.planes.firstOrNull() ?: return null
    val imgW = image.width
    val imgH = image.height
    if (plane.pixelStride != 4 || imgW <= 0 || imgH <= 0) return null
    val rowBytes = imgW * plane.pixelStride
    val source = plane.buffer.duplicate().apply { rewind() }
    if (source.limit() < (imgH - 1) * plane.rowStride + rowBytes) return null
    val pixels = if (plane.rowStride == rowBytes) source else {
      val needed = rowBytes * imgH
      val packed = packedPixels?.takeIf { it.capacity() >= needed }
        ?: ByteBuffer.allocateDirect(needed).also { packedPixels = it }
      packed.clear()
      for (row in 0 until imgH) {
        val offset = row * plane.rowStride
        source.limit(offset + rowBytes)
        source.position(offset)
        packed.put(source)
      }
      packed.flip()
      packed
    }
    val bitmap = scratch?.takeIf { it.width == imgW && it.height == imgH && !it.isRecycled }
      ?: Bitmap.createBitmap(imgW, imgH, Bitmap.Config.ARGB_8888).also {
        scratch?.recycle()
        scratch = it
      }
    bitmap.copyPixelsFromBuffer(pixels)
    val rotation = runCatching { displayManager.getDisplay(id)?.rotation }.getOrNull() ?: Surface.ROTATION_0
    val geometry = DisplayFrameGeometry(imgW, imgH, rotation)
    lastScratchGeometry = geometry
    lastScratchFrameTimeMs = arrivedAt

    val isBlack = FrameMath.isBlack(bitmap)
    // Allocate a single immutable preview bitmap per tick (360p collapsed, 720p expanded/interactive).
    val shortSide = if (isHighResPreview()) INTERACTIVE_SHORT_SIDE else PREVIEW_SHORT_SIDE
    val previewMaxW = geometry.previewWidth(shortSide)
    val previewBitmap = uprightDisplayFrame(bitmap, geometry, maxWidth = previewMaxW)
    val grid = FrameMath.lumaGrid(previewBitmap)
    return CopiedFrame(previewBitmap, geometry, grid, isBlack)
  }

  private fun notifyPreviewListeners(bitmap: Bitmap?, w: Int, h: Int, isRedacted: Boolean) {
    for (listener in previewListeners) {
      listener.onFrame(bitmap, w, h, isRedacted)
    }
  }

  fun invalidate(clearPreview: Boolean = true) {
    val isRedacted: Boolean
    synchronized(lock) {
      earliestFrameTimeMs = SystemClock.elapsedRealtime() + 1
      latest = null
      isRedacted = redacted
    }
    if (clearPreview) {
      notifyPreviewListeners(null, logicalWidth(), logicalHeight(), isRedacted)
    }
  }

  fun discardPendingImages() {
    synchronized(readerLock) { reader.acquireLatestImage()?.close() }
  }

  /** Produces a crisp upright snapshot on the capture thread from the retained full-res scratch buffer. */
  private suspend fun snapshotFullBitmap(threshold: Long): Bitmap? {
    if (closed) return null
    val deferred = CompletableDeferred<Bitmap?>()
    val posted = handler.post {
      val result = runCatching {
        if (closed) return@runCatching null
        val frame = synchronized(lock) {
          latest?.takeIf { it.displayGeneration == displayGeneration && it.frameTimeMs >= threshold }
        } ?: return@runCatching null
        val raw = scratch?.takeIf { !it.isRecycled && lastScratchFrameTimeMs >= threshold }
        val geom = lastScratchGeometry
        if (raw != null && geom != null) {
          uprightDisplayFrame(raw, geom, maxWidth = CAPTURE_MAX_WIDTH)
        } else {
          frame.previewBitmap
        }
      }.getOrNull()
      deferred.complete(result)
    }
    if (!posted) return null
    return withTimeoutOrNull(250L) { deferred.await() }
  }

  suspend fun capture(requireFreshAfterMs: Long? = null, minimumFrameTimeMs: Long = 0): PhoneControlScreenshot? {
    val threshold = maxOf(requireFreshAfterMs ?: 0L, minimumFrameTimeMs)
    captureWaiters.incrementAndGet()
    try {
      val needsRead = synchronized(lock) {
        val current = latest
        current == null || current.frameTimeMs < threshold || (requireFreshAfterMs != null && current.isBlack)
      }
      if (needsRead && !closed) {
        handler.post { readLatestImage() }
        withTimeoutOrNull(if (requireFreshAfterMs != null) 600L else 350L) {
          frameUpdates.first {
            synchronized(lock) {
              val current = latest
              closed || (current != null && current.frameTimeMs >= threshold && (!current.isBlack || requireFreshAfterMs == null))
            }
          }
        }
      }
      val bitmapToEncode = snapshotFullBitmap(threshold) ?: synchronized(lock) {
        latest?.takeIf {
          !closed && it.displayGeneration == displayGeneration && it.frameTimeMs >= threshold
        }?.previewBitmap
      } ?: return null

      // Perform CPU JPEG encoding completely outside synchronized(lock) so UI callers never stall.
      return withContext(Dispatchers.Default) {
        encodePhoneControlJpeg(bitmapToEncode)
      }
    } finally {
      captureWaiters.decrementAndGet()
    }
  }

  fun close() {
    PhoneControlDisplayRegistry.unregister(id, this)
    synchronized(lock) {
      if (closed) return
      closed = true
      latest = null
      frameUpdates.value = ++sequence
    }
    notifyPreviewListeners(null, 0, 0, false)
    previewListeners.clear()
    handler.post {
      readScheduled.set(false)
      handler.removeCallbacks(readLatest)
      synchronized(readerLock) {
        reader.setOnImageAvailableListener(null, null)
        reader.close()
      }
      scratch?.recycle()
      scratch = null
      lastScratchGeometry = null
      packedPixels = null
      thread.quitSafely()
    }
  }

  companion object {
    private const val PREVIEW_FRAME_INTERVAL_MS = 100L // 10 fps collapsed
    private const val EXPANDED_FRAME_INTERVAL_MS = 50L // 20 fps expanded watching
    private const val INTERACTIVE_FRAME_INTERVAL_MS = 33L // 30 fps live touch
    private const val IDLE_DRAIN_INTERVAL_MS = 250L
    private const val PREVIEW_SHORT_SIDE = 360
    private const val INTERACTIVE_SHORT_SIDE = 720
    private const val CAPTURE_MAX_WIDTH = 960
  }
}

/** In-process registry linking AgentDisplay + VirtualDisplayShellBridge to native ExpoView preview widgets. */
internal object PhoneControlDisplayRegistry {
  internal interface DirectInputTarget {
    suspend fun injectTouchEvent(
      displayId: Int,
      action: Int,
      downTime: Long,
      eventTime: Long,
      pointerIds: IntArray,
      xs: FloatArray,
      ys: FloatArray,
    ): Boolean
    suspend fun sendTap(displayId: Int, x: Int, y: Int): Boolean
    suspend fun sendSwipe(displayId: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean
  }

  private val displays = ConcurrentHashMap<Int, WeakReference<AgentDisplay>>()
  @Volatile private var inputTarget: WeakReference<DirectInputTarget>? = null
  private val attachListeners = CopyOnWriteArraySet<(Int) -> Unit>()

  fun register(display: AgentDisplay) {
    if (display.id <= Display.DEFAULT_DISPLAY) return
    displays[display.id] = WeakReference(display)
    for (listener in attachListeners) listener(display.id)
  }

  fun unregister(displayId: Int, display: AgentDisplay) {
    val existing = displays[displayId]?.get()
    if (existing == null || existing === display) displays.remove(displayId)
  }

  fun get(displayId: Int): AgentDisplay? = displays[displayId]?.get()

  fun setInputTarget(target: DirectInputTarget?) {
    inputTarget = target?.let(::WeakReference)
  }

  fun getInputTarget(): DirectInputTarget? = inputTarget?.get()

  fun addAttachListener(listener: (Int) -> Unit) {
    attachListeners.add(listener)
  }

  fun removeAttachListener(listener: (Int) -> Unit) {
    attachListeners.remove(listener)
  }
}
