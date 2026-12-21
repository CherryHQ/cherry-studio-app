package expo.modules.phonecontrol

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.Parcel
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.delay
import java.io.File
import java.lang.reflect.Method
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/** Physical buffer stays fixed while logical screen swaps width/height on 90/270 degree rotation. */
internal data class DisplayFrameGeometry(val bufferWidth: Int, val bufferHeight: Int, val rotation: Int) {
  private val sideways: Boolean get() = rotation == 1 || rotation == 3
  val width: Int get() = if (sideways) bufferHeight else bufferWidth
  val height: Int get() = if (sideways) bufferWidth else bufferHeight

  fun previewWidth(shortSide: Int): Int =
    if (width > height) maxOf(1, (width.toLong() * shortSide / height).toInt()) else shortSide

  fun previewSize(maxWidth: Int): Pair<Int, Int> {
    val w = minOf(maxWidth, width).coerceAtLeast(1)
    return w to maxOf(1, (height.toLong() * w / width.coerceAtLeast(1)).toInt())
  }
}

/** Counter-rotates physical virtual display buffer into logical upright coordinates. */
internal fun uprightDisplayFrame(
  buffer: Bitmap,
  geometry: DisplayFrameGeometry,
  maxWidth: Int = geometry.width,
  paint: Paint = Paint(Paint.FILTER_BITMAP_FLAG),
): Bitmap {
  val (width, height) = geometry.previewSize(maxWidth)
  val result = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
  Canvas(result).apply {
    scale(width.toFloat() / geometry.width, height.toFloat() / geometry.height)
    when (geometry.rotation) {
      1 -> {
        translate(0f, geometry.bufferWidth.toFloat())
        rotate(-90f)
      }
      2 -> {
        translate(geometry.bufferWidth.toFloat(), geometry.bufferHeight.toFloat())
        rotate(180f)
      }
      3 -> {
        translate(geometry.bufferHeight.toFloat(), 0f)
        rotate(90f)
      }
    }
    val content = Rect(0, 0, geometry.bufferWidth, geometry.bufferHeight)
    drawBitmap(buffer, content, content, paint)
  }
  return result
}

/** Frame math for dark-mode-safe black-frame detection (24x24 >= 99.5% dark) and luma grid diffing. */
internal object FrameMath {
  const val GRID_W = 12
  const val GRID_H = 24
  private const val CELL_SAMPLES = 4
  private const val CELL_DELTA = 16
  private const val MIN_CELLS = 3
  private const val BLACK_SAMPLES = 24
  private const val BLACK_LEVEL = 8

  fun lumaGrid(bitmap: Bitmap): IntArray {
    val width = bitmap.width
    val height = bitmap.height
    val out = IntArray(GRID_W * GRID_H)
    val cw = width / GRID_W
    val ch = height / GRID_H
    if (cw == 0 || ch == 0) return out
    for (gy in 0 until GRID_H) {
      for (gx in 0 until GRID_W) {
        var sum = 0L
        for (sy in 0 until CELL_SAMPLES) {
          for (sx in 0 until CELL_SAMPLES) {
            sum += luma(bitmap.getPixel(gx * cw + sx * cw / CELL_SAMPLES, gy * ch + sy * ch / CELL_SAMPLES))
          }
        }
        out[gy * GRID_W + gx] = (sum / (CELL_SAMPLES * CELL_SAMPLES)).toInt()
      }
    }
    return out
  }

  fun differs(a: IntArray?, b: IntArray?): Boolean {
    if (a == null || b == null || a.size != b.size) return false
    return a.indices.count { abs(a[it] - b[it]) > CELL_DELTA } >= MIN_CELLS
  }

  fun isBlack(bitmap: Bitmap): Boolean {
    val width = bitmap.width
    val height = bitmap.height
    if (width <= 1 || height <= 1) return false
    var dark = 0
    val total = BLACK_SAMPLES * BLACK_SAMPLES
    for (gy in 0 until BLACK_SAMPLES) {
      for (gx in 0 until BLACK_SAMPLES) {
        val p = bitmap.getPixel(gx * (width - 1) / (BLACK_SAMPLES - 1), gy * (height - 1) / (BLACK_SAMPLES - 1))
        val alpha = p ushr 24 and 0xff
        val r = p shr 16 and 0xff
        val g = p shr 8 and 0xff
        val b = p and 0xff
        if (alpha <= BLACK_LEVEL || (r <= BLACK_LEVEL && g <= BLACK_LEVEL && b <= BLACK_LEVEL)) dark++
      }
    }
    return dark * 1000 >= total * 995
  }

  private fun luma(p: Int) = ((p shr 16 and 0xff) * 3 + (p shr 8 and 0xff) * 6 + (p and 0xff)) / 10
}

/** Per-display wake helper (Android 16+ wakeUpWithDisplayId) that never wakes Display 0. */
internal object DisplayWake {
  const val WAKE_REASON_APPLICATION = 2
  private const val TAG = "CherryPhoneShell"
  private val SIGNATURE = arrayOf<Class<*>>(
    Long::class.javaPrimitiveType!!,
    Int::class.javaPrimitiveType!!,
    String::class.java,
    String::class.java,
    Int::class.javaPrimitiveType!!,
  )

  fun method(cls: Class<*>): Method? = cls.methods.firstOrNull {
    it.name == "wakeUpWithDisplayId" && it.parameterTypes.contentEquals(SIGNATURE)
  }

  fun wake(power: Any?, method: Method?, opPackageName: String, now: Long, displayId: Int): Boolean {
    if (power == null || method == null) return false
    return try {
      method.invoke(power, now, WAKE_REASON_APPLICATION, "cherry:wake", opPackageName, displayId)
      true
    } catch (error: Throwable) {
      Log.w(TAG, "wakeUpWithDisplayId($displayId) failed", error)
      false
    }
  }
}

/** Keeps an OWN_DISPLAY_GROUP virtual display awake without ever keeping Display 0 awake. */
internal class DisplayAwake(
  private val poke: (Int) -> Boolean,
  private val repeat: (Runnable) -> () -> Unit,
  private val wake: (Int) -> Boolean,
  private val mainOn: () -> Boolean,
  private val now: () -> Long = SystemClock::uptimeMillis,
  private val pause: (Long) -> Unit = SystemClock::sleep,
) {
  private val running = HashMap<Int, () -> Unit>()
  private val woken = HashMap<Int, Long>()
  @Volatile private var unavailable = false

  fun start(displayId: Int) {
    if (unavailable) return
    val cancel = repeat(Runnable {
      if (!mainOn()) wakeGroup(displayId) else synchronized(running) { woken.clear() }
      if (!poke(displayId)) giveUp()
    })
    synchronized(running) { running.put(displayId, cancel) }?.invoke()
    if (unavailable) stopAll()
  }

  fun beforeUse(displayId: Int) {
    if (displayId <= Display.DEFAULT_DISPLAY || synchronized(running) { displayId !in running }) return
    if (mainOn()) {
      synchronized(running) { woken.clear() }
      return
    }
    val at = synchronized(running) { woken[displayId] } ?: (if (wakeGroup(displayId)) now() else return)
    val left = at + SETTLE_MS - now()
    if (left > 0) pause(left)
  }

  private fun wakeGroup(displayId: Int): Boolean {
    if (!wake(displayId)) return false
    val t = now()
    synchronized(running) { if (displayId in running) woken.putIfAbsent(displayId, t) }
    return true
  }

  fun stop(displayId: Int) {
    synchronized(running) {
      woken.remove(displayId)
      running.remove(displayId)
    }?.invoke()
  }

  fun stopAll() {
    synchronized(running) {
      woken.clear()
      running.values.toList().also { running.clear() }
    }.forEach { it() }
  }

  private fun giveUp() {
    unavailable = true
    stopAll()
  }

  companion object {
    const val PERIOD_MS = 4_000L
    const val SETTLE_MS = 500L
    const val EVENT_TOUCH = 2
    private const val DEFAULT_DISPLAY_GROUP = 0
    private val PER_DISPLAY_SIG = arrayOf<Class<*>>(
      Int::class.javaPrimitiveType!!,
      Long::class.javaPrimitiveType!!,
      Int::class.javaPrimitiveType!!,
      Int::class.javaPrimitiveType!!,
    )

    fun needed(flags: Int, ownGroupFlag: Int, groupId: Int?): Boolean =
      (flags and ownGroupFlag) != 0 && groupId != DEFAULT_DISPLAY_GROUP

    fun userActivityMethod(cls: Class<*>): Method? = cls.methods.firstOrNull {
      it.name == "userActivity" && it.parameterTypes.contentEquals(PER_DISPLAY_SIG)
    }

    fun isMainScreenOn(context: Context): Boolean = runCatching {
      val display = context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
      display != null && display.state != Display.STATE_OFF && display.state != Display.STATE_DOZE &&
        display.state != Display.STATE_DOZE_SUSPEND
    }.getOrDefault(true)
  }
}

internal object DisplayOrientation {
  fun rotation(
    bufferWidth: Int,
    bufferHeight: Int,
    current: Int,
    appWidth: Int,
    appHeight: Int,
    requestedOrientation: Int = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
  ): Int? {
    if (bufferWidth == bufferHeight) return null
    val appLandscape = when {
      appWidth > 0 && appHeight > 0 && appWidth != appHeight -> appWidth > appHeight
      else -> requestedLandscape(requestedOrientation) ?: return null
    }
    val naturalLandscape = bufferWidth > bufferHeight
    val currentLandscape = if (current % 2 == 0) naturalLandscape else !naturalLandscape
    if (currentLandscape == appLandscape) return null
    return if (naturalLandscape == appLandscape) 0 else 1
  }

  private fun requestedLandscape(orientation: Int): Boolean? = when (orientation) {
    ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
    ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE,
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE,
    ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE -> true
    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
    ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT,
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT,
    ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT -> false
    else -> null
  }
}

@SuppressLint("PrivateApi")
internal class DisplayOrientationWatch(
  private val taskManager: Any,
  private val active: () -> Boolean,
  private val onRequestedOrientation: (taskId: Int, orientation: Int) -> Unit,
  private val onTaskRemoved: (taskId: Int) -> Unit,
  private val sync: () -> Unit,
) {
  private val thread = HandlerThread("cherry-display-orientation").apply { start() }
  private val handler = Handler(thread.looper)
  private val queued = AtomicBoolean(false)
  @Volatile private var closed = false
  private val requestedOrientationTransactions = setOfNotNull(
    transactionCode("onActivityRequestedOrientationChanged"),
    transactionCode("onTaskRequestedOrientationChanged"),
  )
  private val taskRemovedTransaction = transactionCode("onTaskRemoved")

  private fun requestScan() {
    if (closed) return
    if (queued.compareAndSet(false, true)) {
      handler.postDelayed({
        queued.set(false)
        if (!closed && active()) runCatching(sync)
      }, 50L)
    }
  }

  private val signal = object : Binder() {
    init { attachInterface(null, TASK_LISTENER) }
    override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
      if (code in requestedOrientationTransactions) {
        runCatching {
          data.enforceInterface(TASK_LISTENER)
          onRequestedOrientation(data.readInt(), data.readInt())
        }
        requestScan()
        return true
      }
      if (code == taskRemovedTransaction) {
        runCatching {
          data.enforceInterface(TASK_LISTENER)
          onTaskRemoved(data.readInt())
        }
        requestScan()
        return true
      }
      if (code in FIRST_CALL_TRANSACTION..LAST_CALL_TRANSACTION) {
        requestScan()
        return true
      }
      return super.onTransact(code, data, reply, flags)
    }
  }

  private val listener = runCatching {
    Class.forName("android.app.ITaskStackListener\$Stub")
      .getMethod("asInterface", IBinder::class.java).invoke(null, signal)
  }.getOrNull()

  private val listening = listener != null && runCatching {
    taskManager.javaClass.methods.first { it.name == "registerTaskStackListener" && it.parameterTypes.size == 1 }
      .invoke(taskManager, listener)
  }.isSuccess

  private val poll = object : Runnable {
    override fun run() {
      if (closed || !active()) return
      requestScan()
      handler.postDelayed(this, POLL_MS)
    }
  }

  init {
    if (listening) requestScan() else handler.post(poll)
  }

  fun close() {
    closed = true
    if (listening) {
      runCatching {
        taskManager.javaClass.methods.first { it.name == "unregisterTaskStackListener" && it.parameterTypes.size == 1 }
          .invoke(taskManager, listener)
      }
    }
    handler.removeCallbacksAndMessages(null)
    thread.quitSafely()
  }

  companion object {
    private const val POLL_MS = 500L
    private const val TASK_LISTENER = "android.app.ITaskStackListener"

    private fun transactionCode(callback: String): Int? = runCatching {
      Class.forName("android.app.ITaskStackListener\$Stub")
        .getDeclaredField("TRANSACTION_$callback").apply { isAccessible = true }.getInt(null)
    }.getOrNull()
  }
}

/** Direct IClipboard Binder reader avoiding shell-process Settings ContentProvider crashes. */
@SuppressLint("PrivateApi")
internal class ShellClipboard(private val context: Context) {
  private val manager: ClipboardManager by lazy {
    runCatching {
      ClipboardManager::class.java.getDeclaredConstructor(Context::class.java, Handler::class.java)
        .apply { isAccessible = true }
        .newInstance(context, Handler(Looper.getMainLooper() ?: Looper.myLooper()!!))
    }.getOrElse { checkNotNull(context.getSystemService(ClipboardManager::class.java)) }
  }
  private val service: Any? by lazy {
    runCatching {
      val binder = Class.forName("android.os.ServiceManager")
        .getMethod("getService", String::class.java).invoke(null, "clipboard") as IBinder
      Class.forName("android.content.IClipboard\$Stub")
        .getMethod("asInterface", IBinder::class.java).invoke(null, binder)
    }.getOrNull()
  }
  private val getClip by lazy { method("getPrimaryClip") }
  private val getDescription by lazy { method("getPrimaryClipDescription") }
  private val callerLabel by lazy {
    runCatching {
      val pm = context.packageManager
      pm.getApplicationLabel(pm.getApplicationInfo("com.android.shell", 0)).toString()
    }.getOrDefault("com.android.shell")
  }

  val primaryClip: ClipData?
    get() = getClip.let { if (it == null) manager.primaryClip else call(it) as? ClipData }

  val primaryClipDescription: ClipDescription?
    get() = getDescription.let { if (it == null) manager.primaryClipDescription else call(it) as? ClipDescription }

  fun setPrimaryClip(clip: ClipData) = manager.setPrimaryClip(clip)
  fun clearPrimaryClip() {
    if (Build.VERSION.SDK_INT >= 28) {
      manager.clearPrimaryClip()
    } else {
      manager.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }

  private fun method(name: String): Method? {
    if (service == null) return null
    val type = runCatching { Class.forName("android.content.IClipboard") }.getOrNull() ?: return null
    val s = String::class.java
    val i = Int::class.javaPrimitiveType!!
    val candidates = listOf(
      arrayOf(s, s, i, i),
      arrayOf(s, s, i),
      arrayOf(s, s, s, s, i, i, Boolean::class.javaPrimitiveType!!),
    )
    return candidates.firstNotNullOfOrNull { runCatching { type.getMethod(name, *it) }.getOrNull() }
  }

  private fun call(method: Method): Any? {
    val userId = Process.myUid() / 100_000
    val args: Array<Any?> = when (method.parameterTypes.size) {
      7 -> arrayOf("com.android.shell", callerLabel, "", null, userId, 0, false)
      4 -> arrayOf("com.android.shell", null, userId, 0)
      else -> arrayOf("com.android.shell", null, userId)
    }
    return method.invoke(service, *args)
  }
}

/** Persistent ledger of PLAY_AUDIO modes muted on virtual-display apps so helper crash/restart restores audio cleanly. */
internal class AudioMuteLedger(private val file: File?) {
  private val modes = LinkedHashMap<String, String>()

  init {
    val text = runCatching { file?.takeIf { it.isFile }?.readText() }.getOrNull().orEmpty()
    modes.putAll(parse(text))
  }

  fun contains(packageName: String): Boolean = packageName in modes
  operator fun get(packageName: String): String? = modes[packageName]
  fun packages(): List<String> = modes.keys.toList()

  fun put(packageName: String, mode: String) {
    modes[packageName] = mode
    save()
  }

  fun remove(packageName: String) {
    if (modes.remove(packageName) != null) save()
  }

  fun restoreAll(write: (packageName: String, mode: String) -> Boolean): Boolean {
    packages().forEach { pkg ->
      val mode = restoreMode(modes[pkg])
      if (write(pkg, mode)) remove(pkg)
    }
    return modes.isEmpty()
  }

  private fun save() {
    val target = file ?: return
    runCatching {
      if (modes.isEmpty()) {
        target.delete()
      } else {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(modes.entries.joinToString("") { "${it.key} ${it.value}\n" })
        if (!tmp.renameTo(target)) {
          target.writeText(modes.entries.joinToString("") { "${it.key} ${it.value}\n" })
          tmp.delete()
        }
      }
    }
  }

  companion object {
    const val MUTED_MODE = "deny"
    private val LINE = Regex("""([A-Za-z0-9_.]+)\s+([a-z_]+)""")

    fun restoreMode(prior: String?): String = if (prior.isNullOrEmpty() || prior == "default") "allow" else prior

    fun readMode(output: String): String? =
      Regex("""PLAY_AUDIO:\s*([a-z_]+)""").find(output)?.groupValues?.get(1)
        ?: Regex("""(?m)^Default mode:\s*([a-z_]+)$""").find(output)?.groupValues?.get(1)
        ?: "allow".takeIf { output.trim() == "No operations." }

    private fun parse(text: String): Map<String, String> =
      text.lineSequence()
        .mapNotNull { LINE.matchEntire(it.trim())?.destructured }
        .associate { (pkg, mode) -> pkg to mode }
  }
}

/** Tracks main-screen top-task arrivals during virtual-display actions so leaked launches can be pulled back. */
internal class MainScreenLog(private val keepMs: Long = KEEP_MS) {
  data class Task(
    val taskId: Int,
    val displayId: Int,
    val packageName: String?,
    val userId: Int,
    val topActivity: String?,
    val standard: Boolean = true,
  )

  data class Arrival(
    val taskId: Int,
    val packageName: String?,
    val userId: Int,
    val at: Long,
    val from: Int,
    val sameTask: Boolean,
    val standard: Boolean,
    val topActivity: String? = null,
  )

  private var top: Task? = null
  private var displays: Map<Int, Int> = emptyMap()
  private val arrivals = ArrayDeque<Arrival>()

  fun scan(tasks: List<Task>, now: Long, record: Boolean) {
    val mainTop = tasks.firstOrNull { it.displayId == Display.DEFAULT_DISPLAY }
    val last = top
    if (record && mainTop != null && last != null) {
      when {
        mainTop.taskId != last.taskId -> add(mainTop, now, displays[mainTop.taskId] ?: NEW, sameTask = false)
        mainTop.topActivity != last.topActivity -> add(mainTop, now, Display.DEFAULT_DISPLAY, sameTask = true)
      }
    }
    top = mainTop
    displays = tasks.associate { it.taskId to it.displayId }
    while (arrivals.isNotEmpty() && now - arrivals.first().at > keepMs) arrivals.removeFirst()
  }

  private fun add(task: Task, now: Long, from: Int, sameTask: Boolean) {
    arrivals.addLast(Arrival(task.taskId, task.packageName, task.userId, now, from, sameTask, task.standard, task.topActivity))
  }

  val topTaskId: Int get() = top?.taskId ?: -1
  fun since(since: Long): List<Arrival> = arrivals.filter { it.at >= since }
  fun displayOf(taskId: Int): Int = displays[taskId] ?: -1

  companion object {
    const val NEW = -1
    const val KEEP_MS = 60_000L
  }
}

internal class MainScreenWatch(
  private val taskManager: () -> Any,
  private val tasks: () -> List<MainScreenLog.Task>,
) {
  private val log = MainScreenLog()
  private val thread = HandlerThread("cherry-main-watch").apply { start() }
  private val handler = Handler(thread.looper)
  @Volatile private var until = 0L
  @Volatile private var listening: Boolean? = null
  private val queued = AtomicBoolean(false)
  private val polling = AtomicBoolean(false)
  private val signal = StackSignal()

  fun watch(windowMs: Int): Int {
    val now = SystemClock.uptimeMillis()
    val top = synchronized(log) {
      scanLocked(now, record = now < until)
      until = maxOf(until, now + windowMs.coerceIn(0, MAX_WINDOW_MS))
      log.topTaskId
    }
    if (listening == null) listening = register()
    if (listening == false && polling.compareAndSet(false, true)) handler.post(::poll)
    return top
  }

  fun arrivals(since: Long): Bundle = synchronized(log) {
    val now = SystemClock.uptimeMillis()
    if (now < until + GRACE_MS) scanLocked(now, record = true)
    val list = log.since(since)
    Bundle().apply {
      putIntArray(KEY_TASK, list.map { it.taskId }.toIntArray())
      putStringArray(KEY_PACKAGE, list.map { it.packageName }.toTypedArray())
      putIntArray(KEY_USER, list.map { it.userId }.toIntArray())
      putLongArray(KEY_AT, list.map { it.at }.toLongArray())
      putIntArray(KEY_FROM, list.map { it.from }.toIntArray())
      putBooleanArray(KEY_SAME_TASK, list.map { it.sameTask }.toBooleanArray())
      putBooleanArray(KEY_STANDARD, list.map { it.standard }.toBooleanArray())
      putStringArray(KEY_ACTIVITY, list.map { it.topActivity }.toTypedArray())
      putIntArray(KEY_NOW, list.map { log.displayOf(it.taskId) }.toIntArray())
      putBoolean(KEY_LISTENING, listening == true)
    }
  }

  fun close() {
    if (listening == true) {
      runCatching {
        taskManager().javaClass.methods.first { it.name == "unregisterTaskStackListener" && it.parameterTypes.size == 1 }
          .invoke(taskManager(), listener())
      }
    }
    listening = null
    thread.quitSafely()
  }

  private fun scanLocked(now: Long, record: Boolean) {
    val list = runCatching(tasks).getOrNull() ?: return
    log.scan(list, now, record)
  }

  private fun scan() {
    val now = SystemClock.uptimeMillis()
    if (now >= until) return
    synchronized(log) { scanLocked(now, record = true) }
  }

  private fun onSignal() {
    if (SystemClock.uptimeMillis() >= until) return
    if (queued.compareAndSet(false, true)) {
      handler.postDelayed({
        queued.set(false)
        scan()
      }, COALESCE_MS)
    }
  }

  private fun poll() {
    if (SystemClock.uptimeMillis() >= until) {
      polling.set(false)
      return
    }
    scan()
    handler.postDelayed(::poll, POLL_MS)
  }

  @SuppressLint("PrivateApi")
  private fun listener(): Any =
    Class.forName("android.app.ITaskStackListener\$Stub").getMethod("asInterface", IBinder::class.java)
      .invoke(null, signal)!!

  private fun register(): Boolean = runCatching {
    val am = taskManager()
    am.javaClass.methods.first { it.name == "registerTaskStackListener" && it.parameterTypes.size == 1 }
      .invoke(am, listener())
    true
  }.getOrDefault(false)

  private inner class StackSignal : Binder() {
    init { attachInterface(null, DESCRIPTOR) }
    override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
      if (code in FIRST_CALL_TRANSACTION..LAST_CALL_TRANSACTION) {
        onSignal()
        return true
      }
      return super.onTransact(code, data, reply, flags)
    }
  }

  companion object {
    private const val DESCRIPTOR = "android.app.ITaskStackListener"
    private const val POLL_MS = 100L
    private const val COALESCE_MS = 30L
    private const val GRACE_MS = 2_000L
    private const val MAX_WINDOW_MS = 30_000

    const val KEY_TASK = "task"
    const val KEY_PACKAGE = "package"
    const val KEY_USER = "user"
    const val KEY_AT = "at"
    const val KEY_FROM = "from"
    const val KEY_SAME_TASK = "sameTask"
    const val KEY_STANDARD = "standard"
    const val KEY_ACTIVITY = "activity"
    const val KEY_NOW = "now"
    const val KEY_LISTENING = "listening"
  }
}

/** Evaluates whether a main-screen arrival after a virtual-display action should be pulled back. */
internal object MainScreenSpill {
  data class Arrival(
    val taskId: Int,
    val packageName: String?,
    val at: Long,
    val from: Int,
    val sameTask: Boolean,
    val standard: Boolean,
    val now: Int,
  )

  fun parseArrivals(bundle: Bundle?): List<Arrival> {
    if (bundle == null) return emptyList()
    val tasks = bundle.getIntArray(MainScreenWatch.KEY_TASK) ?: return emptyList()
    val packages = bundle.getStringArray(MainScreenWatch.KEY_PACKAGE) ?: return emptyList()
    val times = bundle.getLongArray(MainScreenWatch.KEY_AT) ?: return emptyList()
    val froms = bundle.getIntArray(MainScreenWatch.KEY_FROM) ?: return emptyList()
    val sameTasks = bundle.getBooleanArray(MainScreenWatch.KEY_SAME_TASK) ?: return emptyList()
    val standards = bundle.getBooleanArray(MainScreenWatch.KEY_STANDARD) ?: return emptyList()
    val nows = bundle.getIntArray(MainScreenWatch.KEY_NOW) ?: return emptyList()
    val count = minOf(tasks.size, packages.size, times.size, froms.size, sameTasks.size, standards.size, nows.size)
    return (0 until count).map { i ->
      Arrival(tasks[i], packages[i], times[i], froms[i], sameTasks[i], standards[i], nows[i])
    }
  }

  fun pickPullBackTasks(
    arrivals: List<Arrival>,
    since: Long,
    windowMs: Long,
    topBefore: Int,
    excludedPackages: Set<String>,
    userTouchedMain: Boolean,
    homePackages: Set<String> = emptySet(),
  ): List<Arrival> {
    if (userTouchedMain) return emptyList()
    val ordered = arrivals.sortedBy { it.at }
    val navReturns = ordered
      .filter {
        (it.packageName in homePackages || !it.standard) &&
          (it.from == MainScreenLog.NEW || it.from == Display.DEFAULT_DISPLAY)
      }
      .map { it.at }
    val picked = LinkedHashMap<Int, Arrival>()
    for (arrival in ordered) {
      if (arrival.at < since || arrival.at > since + windowMs) continue
      val pkg = arrival.packageName ?: continue
      if (!arrival.standard || pkg in excludedPackages) continue
      if (arrival.from != MainScreenLog.NEW && arrival.from != Display.DEFAULT_DISPLAY) continue
      if (arrival.now != Display.DEFAULT_DISPLAY) continue
      if (arrival.taskId == topBefore) continue
      if (isProtectedPhoneControlPackage(pkg)) continue
      // If the user returned to Home / Recents between the action and this arrival, treat it as user-launched.
      if (navReturns.any { it in since..arrival.at }) continue
      picked[arrival.taskId] = arrival
    }
    return picked.values.toList()
  }

  fun isUserMainEvent(eventType: Int): Boolean = when (eventType) {
    AccessibilityEvent.TYPE_VIEW_CLICKED,
    AccessibilityEvent.TYPE_VIEW_LONG_CLICKED,
    AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
    AccessibilityEvent.TYPE_TOUCH_INTERACTION_START -> true
    else -> false
  }
}

/** Waits after an action until UI tree + frame settle instead of returning mid-transition. */
internal object ChangeWait {
  private const val POLL_MS = 120L
  private const val QUIET_MS = 350L
  private const val SETTLED_QUIET_MS = 180L
  private const val CAP_MS = 1_800L

  suspend fun awaitStableChange(
    frame: () -> IntArray?,
    quietForMs: () -> Long,
    treeChanged: () -> Boolean,
    beforeFrame: IntArray?,
    capMs: Long = CAP_MS,
  ): Boolean {
    val start = SystemClock.uptimeMillis()
    val deadline = start + capMs
    var prev = frame()
    while (true) {
      val left = deadline - SystemClock.uptimeMillis()
      if (left <= 0L) {
        val cur = frame()
        return FrameMath.differs(beforeFrame, cur) || treeChanged()
      }
      delay(minOf(POLL_MS, left))
      val cur = frame()
      val quietFor = quietForMs()
      val quiet = quietFor >= QUIET_MS
      val treeDiff = treeChanged()
      if (quiet && treeDiff) return true
      val stable = if (prev == null || cur == null) prev == null && cur == null else !FrameMath.differs(prev, cur)
      val frameChanged = FrameMath.differs(beforeFrame, cur)
      if (treeDiff && frameChanged && stable && cur != null && quietFor >= SETTLED_QUIET_MS) return true
      if (quiet && stable && frameChanged) return true
      prev = cur
    }
  }
}

/** Auto-enables adb_wifi_enabled when WRITE_SECURE_SETTINGS is granted, with 3s settle + NotAllowedHere brake. */
internal class WirelessDebuggingAutoOn(
  private val canWrite: () -> Boolean,
  private val read: () -> Boolean?,
  private val write: () -> Boolean,
  private val now: () -> Long = SystemClock::elapsedRealtime,
) {
  enum class Block { NotAllowedHere, Refused, GaveUp }

  @Volatile var blocked: Block? = null
    private set
  @Volatile var writing = false
    private set
  private var writes = 0
  private var lastWriteAt = 0L

  @Synchronized
  fun reset() {
    writes = 0
    lastWriteAt = 0L
    blocked = null
  }

  suspend fun ensureEnabled(wifiConnected: Boolean): Boolean {
    if (!wifiConnected || !canWrite()) return false
    if (read() == true) return true
    synchronized(this) {
      if (blocked != null || writes >= MAX_WRITES) {
        if (blocked == null) blocked = Block.GaveUp
        return false
      }
      val gap = if (writes <= 0) 0L else (BASE_GAP_MS shl (writes - 1).coerceAtMost(6)).coerceAtMost(MAX_GAP_MS)
      if (lastWriteAt > 0L && now() - lastWriteAt < gap) return false
      writing = true
      writes++
      lastWriteAt = now()
    }
    return try {
      val ok = runCatching(write).getOrDefault(false)
      if (!ok) {
        blocked = Block.Refused
        return false
      }
      if (read() == false) {
        blocked = Block.NotAllowedHere
        return false
      }
      var waited = 0L
      while (waited < SETTLE_MS) {
        delay(POLL_MS)
        waited += POLL_MS
        if (read() == false) {
          blocked = Block.NotAllowedHere
          return false
        }
      }
      true
    } finally {
      writing = false
    }
  }

  companion object {
    private const val SETTLE_MS = 3_000L
    private const val POLL_MS = 250L
    private const val MAX_WRITES = 3
    private const val BASE_GAP_MS = 10_000L
    private const val MAX_GAP_MS = 5L * 60L * 1_000L
  }
}
