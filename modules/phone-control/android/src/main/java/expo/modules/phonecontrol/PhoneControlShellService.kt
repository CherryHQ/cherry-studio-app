package expo.modules.phonecontrol

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.TaskInfo
import android.content.ClipData
import android.content.ClipDescription
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.hardware.input.InputManager
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PersistableBundle
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.InputDevice
import android.view.InputEvent
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.Surface
import java.io.File
import java.lang.reflect.Method
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

@SuppressLint("NewApi")
internal class PhoneControlShellService(
  private val context: Context,
  private val allowedUid: Int,
  private val ownerPackage: String,
) : IPhoneControlShell.Stub() {
  private data class OwnedDisplay(
    val display: VirtualDisplay,
    var surface: Surface,
    var width: Int,
    var height: Int,
    var densityDpi: Int,
    val flags: Int,
    var imeIsolation: Boolean = false,
  ) {
    fun contains(x: Int, y: Int): Boolean {
      val rotation = display.display.rotation
      val sideways = rotation == 1 || rotation == 3
      val maxW = if (sideways) height else width
      val maxH = if (sideways) width else height
      return x in 0 until maxW && y in 0 until maxH
    }
  }

  @SuppressLint("PrivateApi")
  private val displayManager: DisplayManager = runCatching {
    DisplayManager::class.java.getDeclaredConstructor(Context::class.java)
      .apply { isAccessible = true }.newInstance(context)
  }.getOrElse { checkNotNull(context.getSystemService(DisplayManager::class.java)) }

  private val handler = Handler(Looper.getMainLooper())
  private val displays = mutableMapOf<Int, OwnedDisplay>()
  private var orientationWatch: DisplayOrientationWatch? = null
  private val requestedOrientations = ConcurrentHashMap<Int, Int>()
  private val permissionLock = Any()
  private val user = allowedUid / USER_RANGE
  private val runningCommands = mutableSetOf<java.lang.Process>()
  private val audioMuteLedger = AudioMuteLedger(File("/data/local/tmp", "cherry_audio_mute_$allowedUid"))
  private val clipboard by lazy { ShellClipboard(context) }

  private data class SavedClip(val token: String, val original: ClipData?, val target: ComponentName)
  private var savedClip: SavedClip? = null // Guarded by displays.
  @Volatile private var releasing = false

  @get:SuppressLint("PrivateApi")
  private val powerService: Any? by lazy {
    runCatching {
      val binder = systemServiceBinder("power")
      Class.forName("android.os.IPowerManager\$Stub")
        .getMethod("asInterface", IBinder::class.java).invoke(null, binder)
    }.getOrNull()
  }

  private val userActivityMethod: Method? by lazy {
    powerService?.let { DisplayAwake.userActivityMethod(it.javaClass) }
  }

  private val wakeWithDisplayMethod: Method? by lazy {
    powerService?.let { DisplayWake.method(it.javaClass) }
  }

  private val awakeLazy = lazy {
    val timer = Executors.newSingleThreadScheduledExecutor {
      Thread(it, "cherry-display-awake").apply { isDaemon = true }
    }
    DisplayAwake(
      poke = ::pokeDisplayInternal,
      repeat = { runnable ->
        val future = timer.scheduleWithFixedDelay(runnable, 0L, DisplayAwake.PERIOD_MS, TimeUnit.MILLISECONDS)
        return@DisplayAwake { future.cancel(false) }
      },
      wake = ::wakeOwnDisplayInternal,
      mainOn = { DisplayAwake.isMainScreenOn(context) },
    )
  }
  private val awake: DisplayAwake by awakeLazy

  private val mainWatchLazy = lazy { MainScreenWatch({ taskManager }, ::taskRows) }
  private val mainWatch by mainWatchLazy

  private inline fun <T> asShell(action: () -> T): T {
    if (Binder.getCallingUid() != allowedUid) throw SecurityException("Cherry UID required")
    val identity = Binder.clearCallingIdentity()
    try {
      return action()
    } finally {
      Binder.restoreCallingIdentity(identity)
    }
  }

  fun markClientAttached() {
    releasing = false
  }

  fun recoverMuted() {
    synchronized(audioMuteLedger) {
      audioMuteLedger.restoreAll { pkg, mode -> setAppOpsAudioMode(pkg, mode, allowDuringRelease = true) }
    }
  }

  override fun getVersion(): Int = asShell { PhoneControlProtocol.VERSION }

  override fun getPid(): Int = asShell { Process.myPid() }

  override fun getCapabilities(): Bundle = asShell {
    synchronized(displays) {
      val active = displays.values.firstOrNull()
      Bundle().apply {
        putInt("uid", Process.myUid())
        putInt("pid", Process.myPid())
        putInt("apiLevel", Build.VERSION.SDK_INT)
        putBoolean(
          "supportsTrustedDisplay",
          Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission("android.permission.ADD_TRUSTED_DISPLAY") == PackageManager.PERMISSION_GRANTED,
        )
        putBoolean(
          "supportsImeIsolation",
          windowManager != null &&
            context.checkSelfPermission("android.permission.INTERNAL_SYSTEM_WINDOW") == PackageManager.PERMISSION_GRANTED,
        )
        putBoolean("supportsMultiTouch", true)
        active?.let {
          putBoolean("independentFocus", (it.display.display.flags and DISPLAY_FLAG_OWN_FOCUS) != 0)
          putBoolean("imeIsolation", it.imeIsolation)
        }
      }
    }
  }

  override fun createDisplay(surface: Surface?, width: Int, height: Int, densityDpi: Int, trusted: Boolean): Int =
    asShell {
      var createdId = Display.INVALID_DISPLAY
      var createdFlags = 0
      var retained = false
      synchronized(displays) {
        try {
          if (releasing || displays.isNotEmpty() || surface == null || !surface.isValid ||
            width !in 1..4096 || height !in 1..4096 || densityDpi !in 72..1000
          ) return@synchronized Display.INVALID_DISPLAY
          var displayId = Display.INVALID_DISPLAY
          var ownedRef: OwnedDisplay? = null
          val callback = object : VirtualDisplay.Callback() {
            override fun onStopped() {
              val watchToClose = synchronized(displays) {
                val current = displays[displayId]
                if (current != null && current === ownedRef) {
                  releaseDisplayLocked(displayId)
                  if (displays.isEmpty()) orientationWatch.also { orientationWatch = null } else null
                } else null
              }
              if (awakeLazy.isInitialized()) awake.stop(displayId)
              watchToClose?.close()
              if (watchToClose != null) requestedOrientations.clear()
            }
          }
          fun create(flags: Int): VirtualDisplay? = runCatching {
            displayManager.createVirtualDisplay(
              "Cherry Phone Control", width, height, densityDpi, surface, flags, callback, handler,
            )
          }.getOrNull()

          val trustedFlags = displayFlags(Build.VERSION.SDK_INT, trusted = true)
          val fallbackFlags = displayFlags(Build.VERSION.SDK_INT, trusted = false)
          val display = (if (trusted) create(trustedFlags)?.also { createdFlags = trustedFlags } else null)
            ?: create(fallbackFlags)?.also { createdFlags = fallbackFlags }
            ?: return@synchronized Display.INVALID_DISPLAY
          displayId = display.display.displayId
          val owned = OwnedDisplay(display, surface, width, height, densityDpi, createdFlags)
          ownedRef = owned
          displays[displayId] = owned
          retained = true
          createdId = displayId
        } finally {
          if (!retained) surface?.release()
        }
      }
      if (createdId <= Display.DEFAULT_DISPLAY) return@asShell Display.INVALID_DISPLAY

      setFullscreenWindowingMode(createdId)
      ensureOrientationWatch()
      val imeIsolated = applyImePolicy(createdId, DISPLAY_IME_POLICY_LOCAL) ||
        applyImePolicy(createdId, DISPLAY_IME_POLICY_HIDE)
      synchronized(displays) { displays[createdId]?.imeIsolation = imeIsolated }
      if (DisplayAwake.needed(createdFlags, VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP, displayGroup(createdId))) {
        awake.start(createdId)
      }
      createdId
    }

  override fun resizeDisplay(
    displayId: Int,
    surface: Surface?,
    width: Int,
    height: Int,
    densityDpi: Int,
  ): Boolean = asShell {
    synchronized(displays) {
      val owned = displays[displayId] ?: run {
        surface?.release()
        return@synchronized false
      }
      if (releasing || surface == null || !surface.isValid ||
        width !in 1..4096 || height !in 1..4096 || densityDpi !in 72..1000
      ) {
        surface?.release()
        return@synchronized false
      }
      val oldMetrics = DisplayMetrics().also { owned.display.display.getRealMetrics(it) }
      val oldMode = owned.display.display.mode
      val oldSurface = owned.surface
      try {
        owned.display.resize(width, height, densityDpi)
        owned.display.surface = surface
        owned.surface = surface
        owned.width = width
        owned.height = height
        owned.densityDpi = densityDpi
        if (oldSurface !== surface) oldSurface.release()
        true
      } catch (error: Throwable) {
        Log.w(TAG, "resizeDisplay failed", error)
        runCatching {
          owned.display.resize(oldMode.physicalWidth, oldMode.physicalHeight, oldMetrics.densityDpi)
          owned.display.surface = oldSurface
        }
        if (surface !== oldSurface) surface.release()
        false
      }
    }
  }

  override fun destroyDisplay(displayId: Int) = asShell {
    if (awakeLazy.isInitialized()) awake.stop(displayId)
    val watch = synchronized(displays) {
      releaseDisplayLocked(displayId)
      if (displays.isEmpty()) orientationWatch.also { orientationWatch = null } else null
    }
    watch?.close()
    if (watch != null) requestedOrientations.clear()
  }

  override fun releaseAll() = asShell {
    releaseAllInternal()
  }

  override fun shutdown() = asShell {
    try {
      releaseAllInternal()
      if (mainWatchLazy.isInitialized()) mainWatch.close()
    } finally {
      handler.post { exitProcess(0) }
    }
  }

  fun releaseAllInternal() {
    synchronized(runningCommands) {
      releasing = true
      runningCommands.forEach { runCatching { it.destroyForcibly() } }
    }
    if (awakeLazy.isInitialized()) awake.stopAll()
    val watch = synchronized(displays) {
      displays.keys.toList().forEach(::releaseDisplayLocked)
      orientationWatch.also { orientationWatch = null }
    }
    watch?.close()
    requestedOrientations.clear()
    synchronized(audioMuteLedger) {
      audioMuteLedger.restoreAll { pkg, mode -> setAppOpsAudioMode(pkg, mode, allowDuringRelease = true) }
    }
    releasing = false
  }

  private fun releaseDisplayLocked(displayId: Int) {
    val owned = displays.remove(displayId) ?: return
    restoreClipboard()
    runCatching { owned.display.release() }
    runCatching { owned.surface.release() }
  }

  override fun launchApp(displayId: Int, packageName: String?, componentName: String?): Boolean = owned(displayId) {
    if (!allowedPackage(packageName) || componentName == null ||
      !PhoneControlProtocol.componentPattern.matches(componentName) ||
      componentName.substringBefore('/') != packageName
    ) return@owned false
    if (awakeLazy.isInitialized()) awake.beforeUse(displayId)
    startActivity(displayId, "-n", componentName)
  }

  override fun bringToFront(packageName: String?): Boolean = asShell {
    if (packageName == null || !allowedPackage(packageName)) return@asShell false
    startActivity(Display.DEFAULT_DISPLAY, "-p", packageName)
  }

  override fun moveTask(taskId: Int, displayId: Int): Boolean = asShell {
    if (taskId < 0) return@asShell false
    if (displayId != Display.DEFAULT_DISPLAY && synchronized(displays) { displayId !in displays }) {
      return@asShell false
    }
    if (displayId > Display.DEFAULT_DISPLAY && awakeLazy.isInitialized()) awake.beforeUse(displayId)
    runCatching {
      taskManager.javaClass.getMethod("moveRootTaskToDisplay", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
        .invoke(taskManager, taskId, displayId)
      true
    }.getOrElse {
      runProcess(START_TIMEOUT_MS, "/system/bin/am", "display", "move-stack", taskId.toString(), displayId.toString())
    }
  }

  override fun topTaskId(displayId: Int): Int = asShell {
    runCatching {
      tasksOn(displayId).firstOrNull()?.let { TASK_INFO.getField("taskId").getInt(it) } ?: -1
    }.getOrDefault(-1)
  }

  override fun watchMainScreen(windowMs: Int): Int = asShell {
    runCatching { mainWatch.watch(windowMs) }.getOrDefault(-1)
  }

  override fun mainScreenArrivals(sinceUptimeMs: Long): Bundle = asShell {
    runCatching { mainWatch.arrivals(sinceUptimeMs) }.getOrDefault(Bundle())
  }

  override fun setAudioMuted(packageName: String?, muted: Boolean): Boolean = asShell {
    if (packageName == null || !allowedPackage(packageName)) return@asShell false
    synchronized(audioMuteLedger) {
      if (muted) {
        if (audioMuteLedger.contains(packageName)) return@synchronized true
        val prior = readAppOpsAudioMode(packageName) ?: return@synchronized false
        if (!setAppOpsAudioMode(packageName, AudioMuteLedger.MUTED_MODE)) return@synchronized false
        audioMuteLedger.put(packageName, prior)
        true
      } else {
        val prior = audioMuteLedger[packageName]
        val targetMode = AudioMuteLedger.restoreMode(prior)
        val restored = setAppOpsAudioMode(packageName, targetMode)
        if (restored) audioMuteLedger.remove(packageName)
        restored
      }
    }
  }

  private fun readAppOpsAudioMode(packageName: String): String? {
    val (code, output) = runProcessOutput(START_TIMEOUT_MS, "/system/bin/appops", "get", "--user", user.toString(), packageName, "PLAY_AUDIO")
    if (code != 0) return null
    return AudioMuteLedger.readMode(output)
  }

  private fun setAppOpsAudioMode(
    packageName: String,
    mode: String,
    allowDuringRelease: Boolean = false,
  ): Boolean {
    if (!MODE_PATTERN.matches(mode)) return false
    return runProcessOutput(
      START_TIMEOUT_MS,
      allowDuringRelease,
      "/system/bin/appops", "set", "--user", user.toString(), packageName, "PLAY_AUDIO", mode,
    ).first == 0
  }

  private val settingsPackage by lazy {
    Intent(Settings.ACTION_SETTINGS).resolveActivity(context.packageManager)?.packageName
  }

  private fun allowedPackage(packageName: String?): Boolean =
    packageName != null && PhoneControlProtocol.packagePattern.matches(packageName) &&
      packageName != ownerPackage && packageName != settingsPackage && !isProtectedPhoneControlPackage(packageName)

  private fun startActivity(displayId: Int, selector: String, target: String): Boolean =
    runProcess(
      START_TIMEOUT_MS,
      "/system/bin/am", "start", "--user", user.toString(), "--display", displayId.toString(),
      "-f", "0x10000000", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
      selector, target,
    )

  private val taskManager by lazy {
    Class.forName("android.app.ActivityTaskManager").getMethod("getService").invoke(null)!!
  }

  private val rootTasksOnDisplay by lazy {
    Class.forName("android.app.IActivityTaskManager")
      .getMethod("getAllRootTaskInfosOnDisplay", Integer.TYPE)
  }

  private fun tasksOn(displayId: Int): List<Any> {
    val methods = taskManager.javaClass.methods.filter { it.name == "getTasks" }
    val withDisplay = methods.firstOrNull { it.parameterTypes.size == 4 }
    val raw = if (withDisplay != null) {
      withDisplay.invoke(taskManager, MAX_TASKS, false, false, displayId)
    } else {
      methods.first { it.parameterTypes.size == 3 }.invoke(taskManager, MAX_TASKS, false, false)
    } as List<*>
    val displayField = TASK_INFO.getField("displayId")
    return raw.filterNotNull().filter { displayField.getInt(it) == displayId }
  }

  private fun allTasks(): List<Any> {
    val methods = taskManager.javaClass.methods.filter { it.name == "getTasks" }
    val withDisplay = methods.firstOrNull { it.parameterTypes.size == 4 }
    val raw = if (withDisplay != null) {
      withDisplay.invoke(taskManager, MAX_TASKS, false, false, Display.INVALID_DISPLAY)
    } else {
      methods.first { it.parameterTypes.size == 3 }.invoke(taskManager, MAX_TASKS, false, false)
    } as List<*>
    return raw.filterNotNull()
  }

  private fun taskRows(): List<MainScreenLog.Task> {
    val idField = TASK_INFO.getField("taskId")
    val displayField = TASK_INFO.getField("displayId")
    val userField = runCatching { TASK_INFO.getField("userId") }.getOrNull()
    val typeField = runCatching { TASK_INFO.getField("topActivityType") }.getOrNull()
    return allTasks().map { task ->
      val top = TASK_INFO.getField("topActivity").get(task) as? ComponentName
      val base = runCatching { TASK_INFO.getField("baseActivity").get(task) as? ComponentName }.getOrNull()
      MainScreenLog.Task(
        taskId = idField.getInt(task),
        displayId = displayField.getInt(task),
        packageName = top?.packageName ?: base?.packageName,
        userId = userField?.getInt(task) ?: -1,
        topActivity = top?.className,
        standard = typeField?.getInt(task)?.let { it == ACTIVITY_TYPE_UNDEFINED || it == ACTIVITY_TYPE_STANDARD } ?: true,
      )
    }
  }

  private fun topTaskUid(displayId: Int): Int? = runCatching {
    if (Build.VERSION.SDK_INT < 33) return null
    val task = tasksOn(displayId).firstOrNull() ?: return null
    val top = TASK_INFO.getField("topActivity").get(task) as? ComponentName ?: return null
    val taskUser = runCatching { TASK_INFO.getField("userId").getInt(task) }.getOrDefault(user)
    val pm = context.packageManager
    (pm.javaClass.getMethod("getPackageUidAsUser", String::class.java, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
      .invoke(pm, top.packageName, 0, taskUser) as Int).takeIf { it >= 0 }
  }.getOrNull()

  private fun visibleComponent(displayId: Int): ComponentName? = runCatching {
    if (releasing || displays[displayId]?.display?.display?.isValid != true) return null
    val tasks = rootTasksOnDisplay.invoke(taskManager, displayId) as? List<*> ?: return null
    tasks.filterIsInstance<TaskInfo>().firstOrNull {
      runCatching { it.javaClass.getField("visible").getBoolean(it) }.getOrDefault(false) ||
        runCatching { it.javaClass.getField("isVisible").getBoolean(it) }.getOrDefault(false)
    }?.topActivity ?: tasks.filterIsInstance<TaskInfo>().firstOrNull()?.topActivity
  }.getOrNull()

  override fun topPackage(displayId: Int): String? = asShell {
    synchronized(displays) { visibleComponent(displayId)?.packageName }
  }

  override fun topActivity(displayId: Int): String? = asShell {
    synchronized(displays) { visibleComponent(displayId)?.className }
  }

  private fun clipboardTarget(id: Int): ComponentName? {
    if (context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) return null
    return visibleComponent(id)?.takeIf { allowedPackage(it.packageName) }
  }

  override fun setClipText(text: String?): Int = asShell {
    synchronized(displays) {
      val id = displays.keys.singleOrNull() ?: return@synchronized -1
      if (user != Process.myUid() / USER_RANGE || text == null || text.length > 16_384 ||
        !restoreClipboard()
      ) return@synchronized -1
      val target = clipboardTarget(id) ?: return@synchronized -1
      runCatching {
        val original = clipboard.primaryClip
        if (original != null && (original.itemCount != 1 ||
            original.getItemAt(0).text == null || original.getItemAt(0).uri != null ||
            original.getItemAt(0).intent != null)
        ) return@synchronized -1
        val token = UUID.randomUUID().toString()
        val clip = ClipData.newPlainText("Cherry", text)
        clip.description.extras = PersistableBundle().apply {
          putString(CLIP_OWNER, token)
          putBoolean(SUPPRESS_CLIPBOARD_OVERLAY, true)
          if (Build.VERSION.SDK_INT >= 33) putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
        }
        clipboard.setPrimaryClip(clip)
        savedClip = SavedClip(token, original, target)
        0
      }.getOrDefault(-1)
    }
  }

  override fun restoreClip(): Boolean = asShell { synchronized(displays) { restoreClipboard() } }

  private fun restoreClipboard(): Boolean {
    val saved = savedClip ?: return true
    return runCatching {
      if (clipboard.primaryClipDescription?.extras?.getString(CLIP_OWNER) == saved.token) {
        if (saved.original == null) {
          clipboard.clearPrimaryClip()
        } else {
          val restoreCopy = ClipData(saved.original).apply {
            val extras = PersistableBundle(description.extras ?: PersistableBundle()).apply {
              putBoolean(SUPPRESS_CLIPBOARD_OVERLAY, true)
            }
            description.extras = extras
          }
          clipboard.setPrimaryClip(restoreCopy)
        }
      }
      savedClip = null
      true
    }.getOrDefault(false)
  }

  @SuppressLint("PrivateApi")
  private fun inputManager(): Any = runCatching {
    Class.forName("android.hardware.input.InputManagerGlobal").getMethod("getInstance").invoke(null)
  }.getOrNull()
    ?: runCatching { InputManager::class.java.getMethod("getInstance").invoke(null) }.getOrNull()
    ?: checkNotNull(context.getSystemService(InputManager::class.java))

  @SuppressLint("PrivateApi")
  private fun injectInput(event: InputEvent, displayId: Int, waitForFinish: Boolean): Boolean = runCatching {
    if (awakeLazy.isInitialized()) awake.beforeUse(displayId)
    InputEvent::class.java.getMethod("setDisplayId", Int::class.javaPrimitiveType).invoke(event, displayId)
    val manager = inputManager()
    val mode = if (waitForFinish) INJECT_MODE_WAIT_FOR_FINISH else INJECT_MODE_ASYNC
    manager.javaClass.getMethod("injectInputEvent", InputEvent::class.java, Int::class.javaPrimitiveType)
      .invoke(manager, event, mode) == true
  }.getOrDefault(false)

  @SuppressLint("PrivateApi")
  private fun injectInputTargeted(event: InputEvent, displayId: Int, targetUid: Int): Boolean = runCatching {
    if (awakeLazy.isInitialized()) awake.beforeUse(displayId)
    InputEvent::class.java.getMethod("setDisplayId", Int::class.javaPrimitiveType).invoke(event, displayId)
    val manager = inputManager()
    manager.javaClass.getMethod(
      "injectInputEvent",
      InputEvent::class.java,
      Int::class.javaPrimitiveType,
      Int::class.javaPrimitiveType,
    ).invoke(manager, event, INJECT_MODE_WAIT_FOR_FINISH, targetUid) == true
  }.getOrDefault(false)

  override fun injectCtrlKey(displayId: Int, keyCode: Int): Boolean = owned(displayId) {
    if (keyCode != KeyEvent.KEYCODE_A && keyCode != KeyEvent.KEYCODE_V) return@owned false
    val target = clipboardTarget(displayId) ?: return@owned false
    if (keyCode == KeyEvent.KEYCODE_V) {
      val saved = savedClip ?: return@owned false
      if (saved.target != target || clipboard.primaryClipDescription?.extras?.getString(CLIP_OWNER) != saved.token) {
        return@owned false
      }
    }
    val downTime = SystemClock.uptimeMillis()
    val ctrl = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
    fun key(action: Int, code: Int, meta: Int): KeyEvent =
      KeyEvent(
        downTime, SystemClock.uptimeMillis(), action, code, 0, meta,
        KeyCharacterMap.VIRTUAL_KEYBOARD, 0, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD,
      )
    var modifierDown = false
    try {
      if (!injectInput(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_CTRL_LEFT, ctrl), displayId, waitForFinish = true)) {
        return@owned input(displayId, 3_000, "keycombination", KeyEvent.KEYCODE_CTRL_LEFT.toString(), keyCode.toString())
      }
      modifierDown = true
      val keyDown = injectInput(key(KeyEvent.ACTION_DOWN, keyCode, ctrl), displayId, waitForFinish = true)
      val keyUp = keyDown && injectInput(key(KeyEvent.ACTION_UP, keyCode, ctrl), displayId, waitForFinish = true)
      keyUp
    } finally {
      if (modifierDown) {
        val up = key(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_CTRL_LEFT, 0)
        if (!injectInput(up, displayId, waitForFinish = true)) {
          injectInput(up, displayId, waitForFinish = true)
        }
      }
    }
  }

  override fun injectTap(displayId: Int, x: Int, y: Int): Boolean = owned(displayId) {
    if (!contains(x, y)) return@owned false
    val now = SystemClock.uptimeMillis()
    val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x.toFloat(), y.toFloat(), 0)
    val up = MotionEvent.obtain(now, now + TAP_HOLD_MS, MotionEvent.ACTION_UP, x.toFloat(), y.toFloat(), 0)
    try {
      down.source = InputDevice.SOURCE_TOUCHSCREEN
      up.source = InputDevice.SOURCE_TOUCHSCREEN
      if (injectInput(down, displayId, waitForFinish = false)) {
        SystemClock.sleep(TAP_HOLD_MS)
        injectInput(up, displayId, waitForFinish = true) || injectInput(up, displayId, waitForFinish = true)
      } else {
        input(displayId, 3_000, "tap", x.toString(), y.toString())
      }
    } finally {
      down.recycle()
      up.recycle()
    }
  }

  override fun injectSwipe(displayId: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean =
    owned(displayId) {
      if (durationMs !in 1..5_000 || !contains(x1, y1) || !contains(x2, y2)) return@owned false
      val steps = (durationMs / 16).coerceIn(4, 60)
      val xs = IntArray(steps + 1) { i -> x1 + ((x2 - x1) * i) / steps }
      val ys = IntArray(steps + 1) { i -> y1 + ((y2 - y1) * i) / steps }
      val times = LongArray(steps + 1) { i -> (durationMs.toLong() * i) / steps }
      sendStrokeInternal(displayId, xs, ys, times) ||
        input(displayId, durationMs + 2_000L, "swipe", x1.toString(), y1.toString(), x2.toString(), y2.toString(), durationMs.toString())
    }

  override fun injectStroke(displayId: Int, xs: IntArray?, ys: IntArray?, times: LongArray?): Boolean = owned(displayId) {
    if (xs == null || ys == null || times == null) return@owned false
    sendStrokeInternal(displayId, xs, ys, times)
  }

  private fun sendStrokeInternal(displayId: Int, xs: IntArray, ys: IntArray, times: LongArray): Boolean {
    val n = times.size
    if (n < 2 || n > STROKE_MAX_POINTS || xs.size != n || ys.size != n ||
      times[0] != 0L || times.last() > STROKE_MAX_MS || (1 until n).any { times[it] < times[it - 1] }
    ) return false
    val down = SystemClock.uptimeMillis()
    fun buildEvent(i: Int, action: Int): MotionEvent {
      val props = MotionEvent.PointerProperties().apply {
        id = 0
        toolType = MotionEvent.TOOL_TYPE_FINGER
      }
      val coords = MotionEvent.PointerCoords().apply {
        x = xs[i].toFloat()
        y = ys[i].toFloat()
        pressure = if (action == MotionEvent.ACTION_UP) 0f else 1f
        size = 1f
      }
      return MotionEvent.obtain(
        down, down + times[i], action, 1, arrayOf(props), arrayOf(coords),
        0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0,
      )
    }
    fun send(i: Int, action: Int, waitForFinish: Boolean): Boolean {
      val wait = down + times[i] - SystemClock.uptimeMillis()
      if (wait > 0L) SystemClock.sleep(wait)
      val event = buildEvent(i, action)
      return try {
        injectInput(event, displayId, waitForFinish)
      } finally {
        event.recycle()
      }
    }
    if (!send(0, MotionEvent.ACTION_DOWN, waitForFinish = false)) return false
    for (i in 1 until n) send(i, MotionEvent.ACTION_MOVE, waitForFinish = false)
    return send(n - 1, MotionEvent.ACTION_UP, waitForFinish = true) ||
      send(n - 1, MotionEvent.ACTION_UP, waitForFinish = true)
  }

  override fun injectTouchEvent(
    displayId: Int,
    action: Int,
    downTime: Long,
    eventTime: Long,
    pointerIds: IntArray?,
    xs: FloatArray?,
    ys: FloatArray?,
  ): Boolean = owned(displayId) {
    val ids = pointerIds ?: return@owned false
    val px = xs ?: return@owned false
    val py = ys ?: return@owned false
    val n = ids.size
    if (n !in 1..TOUCH_MAX_POINTERS || px.size != n || py.size != n) return@owned false
    if (ids.any { it !in 0..31 } || ids.toSet().size != n ||
      px.any { !it.isFinite() } || py.any { !it.isFinite() }
    ) return@owned false
    val masked = action and MotionEvent.ACTION_MASK
    if (masked !in ALLOWED_TOUCH_ACTIONS ||
      (action and (MotionEvent.ACTION_MASK or MotionEvent.ACTION_POINTER_INDEX_MASK).inv()) != 0
    ) return@owned false
    val actionIndex = (action and MotionEvent.ACTION_POINTER_INDEX_MASK) ushr MotionEvent.ACTION_POINTER_INDEX_SHIFT
    val validPointers = when (masked) {
      MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP -> n == 1 && actionIndex == 0
      MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP -> n >= 2 && actionIndex < n
      else -> actionIndex == 0
    }
    if (!validPointers) return@owned false
    val now = SystemClock.uptimeMillis()
    val safeEventTime = if (eventTime > 0L) eventTime.coerceAtMost(now) else now
    val safeDownTime = if (downTime > 0L) downTime.coerceAtMost(safeEventTime) else safeEventTime
    val props = Array(n) { i ->
      MotionEvent.PointerProperties().apply {
        id = ids[i]
        toolType = MotionEvent.TOOL_TYPE_FINGER
      }
    }
    val coords = Array(n) { i ->
      val released = masked == MotionEvent.ACTION_UP || masked == MotionEvent.ACTION_CANCEL ||
        (masked == MotionEvent.ACTION_POINTER_UP && i == actionIndex)
      MotionEvent.PointerCoords().apply {
        x = px[i]
        y = py[i]
        pressure = if (released) 0f else 1f
        size = 1f
      }
    }
    val ev = MotionEvent.obtain(
      safeDownTime, safeEventTime, action, n, props, coords,
      0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0,
    ) ?: return@owned false
    try {
      injectInput(ev, displayId, waitForFinish = masked == MotionEvent.ACTION_UP || masked == MotionEvent.ACTION_CANCEL)
    } finally {
      ev.recycle()
    }
  }

  override fun injectKey(displayId: Int, keyCode: Int): Boolean = owned(displayId) {
    if (keyCode !in supportedKeys) return@owned false
    val now = SystemClock.uptimeMillis()
    val down = KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD)
    val up = KeyEvent.changeAction(down, KeyEvent.ACTION_UP)
    val uid = topTaskUid(displayId)
    if (uid != null && injectInputTargeted(down, displayId, uid)) {
      return@owned injectInputTargeted(up, displayId, uid) || injectInputTargeted(up, displayId, uid)
    }
    if (injectInput(down, displayId, waitForFinish = true)) {
      return@owned injectInput(up, displayId, waitForFinish = true) || injectInput(up, displayId, waitForFinish = true)
    }
    input(displayId, 3_000, "keyevent", keyCode.toString())
  }

  private fun input(displayId: Int, timeoutMs: Long, vararg args: String): Boolean =
    runProcess(timeoutMs, "/system/bin/input", "-d", displayId.toString(), *args)

  override fun setImePolicy(displayId: Int, policy: Int): Boolean = owned(displayId) {
    if (policy != DISPLAY_IME_POLICY_LOCAL && policy != DISPLAY_IME_POLICY_HIDE) return@owned false
    imeIsolation = applyImePolicy(displayId, policy)
    imeIsolation
  }

  private fun applyImePolicy(displayId: Int, policy: Int): Boolean = runCatching {
    val manager = windowManager ?: return false
    val api = Class.forName("android.view.IWindowManager")
    api.getMethod("setDisplayImePolicy", Integer.TYPE, Integer.TYPE).invoke(manager, displayId, policy)
    api.getMethod("getDisplayImePolicy", Integer.TYPE).invoke(manager, displayId) == policy
  }.getOrDefault(false)

  @SuppressLint("PrivateApi")
  private fun setFullscreenWindowingMode(displayId: Int) {
    val ok = runCatching {
      val wm = windowManager ?: return@runCatching false
      wm.javaClass.getMethod("setWindowingMode", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
        .invoke(wm, displayId, WINDOWING_MODE_FULLSCREEN)
      true
    }.getOrDefault(false)
    if (!ok) {
      runProcess(START_TIMEOUT_MS, "/system/bin/wm", "set-display-windowing-mode", "-d", displayId.toString(), "1")
    }
  }

  @SuppressLint("PrivateApi")
  private fun displayGroup(displayId: Int): Int? = runCatching {
    val global = Class.forName("android.hardware.display.DisplayManagerGlobal").getMethod("getInstance").invoke(null)!!
    val info = global.javaClass.getMethod("getDisplayInfo", Int::class.javaPrimitiveType).invoke(global, displayId)!!
    info.javaClass.getField("displayGroupId").getInt(info)
  }.getOrNull()

  private fun ensureOrientationWatch() {
    if (Build.VERSION.SDK_INT < 34 || synchronized(displays) { orientationWatch != null }) return
    val watch = runCatching {
      DisplayOrientationWatch(
        taskManager = taskManager,
        active = { synchronized(displays) { displays.isNotEmpty() } },
        onRequestedOrientation = { taskId, orientation -> requestedOrientations[taskId] = orientation },
        onTaskRemoved = { taskId -> requestedOrientations.remove(taskId) },
        sync = ::syncDisplayOrientations,
      )
    }.getOrNull() ?: return
    val spare = synchronized(displays) {
      if (orientationWatch == null && displays.isNotEmpty()) {
        orientationWatch = watch
        null
      } else watch
    }
    spare?.close()
  }

  @SuppressLint("PrivateApi")
  private fun syncDisplayOrientations() {
    val ours = synchronized(displays) { displays.toMap() }
    if (ours.isEmpty()) return
    val grouped = runCatching {
      val displayField = TASK_INFO.getField("displayId")
      allTasks().groupBy { displayField.getInt(it) }
    }.getOrNull() ?: return
    for ((id, owned) in ours) {
      runCatching {
        val task = grouped[id]?.firstOrNull() ?: return@runCatching
        val taskId = TASK_INFO.getField("taskId").getInt(task)
        val compat = runCatching { TASK_INFO.getField("appCompatTaskInfo").get(task) }.getOrNull() ?: task
        val cls = compat.javaClass
        if (!runCatching { cls.getField("topActivityBoundsLetterboxed").getBoolean(compat) }.getOrDefault(true)) {
          return@runCatching
        }
        val appWidth = runCatching { cls.getField("topActivityLetterboxWidth").getInt(compat) }.getOrDefault(0)
        val appHeight = runCatching { cls.getField("topActivityLetterboxHeight").getInt(compat) }.getOrDefault(0)
        val display = owned.display.display
        val mode = display.mode
        val rotation = DisplayOrientation.rotation(
          mode.physicalWidth,
          mode.physicalHeight,
          display.rotation,
          appWidth,
          appHeight,
          requestedOrientations[taskId] ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
        ) ?: return@runCatching
        if (synchronized(displays) { id !in displays }) return@runCatching
        val ok = runCatching {
          val wm = windowManager ?: return@runCatching false
          val method = wm.javaClass.methods.first { it.name == "freezeDisplayRotation" }
          if (method.parameterTypes.size == 3) method.invoke(wm, id, rotation, "cherry")
          else method.invoke(wm, id, rotation)
          true
        }.getOrDefault(false)
        if (!ok) {
          runProcess(START_TIMEOUT_MS, "/system/bin/wm", "user-rotation", "-d", id.toString(), "lock", rotation.toString())
        }
      }
    }
  }

  override fun pokeDisplay(displayId: Int): Boolean = owned(displayId) {
    if (!DisplayAwake.needed(flags, VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP, displayGroup(displayId))) {
      return@owned false
    }
    pokeDisplayInternal(displayId)
  }

  override fun wakeDisplay(displayId: Int): Boolean = owned(displayId) {
    wakeOwnDisplayInternal(displayId)
  }

  private fun pokeDisplayInternal(displayId: Int): Boolean {
    val power = powerService ?: return false
    val method = userActivityMethod ?: return false
    return runCatching {
      method.invoke(power, displayId, SystemClock.uptimeMillis(), DisplayAwake.EVENT_TOUCH, 0)
      true
    }.getOrDefault(false)
  }

  private fun wakeOwnDisplayInternal(displayId: Int): Boolean =
    displayId > Display.DEFAULT_DISPLAY && synchronized(displays) { displayId in displays } &&
      DisplayWake.wake(powerService, wakeWithDisplayMethod, context.opPackageName, SystemClock.uptimeMillis(), displayId)

  override fun grantRecommendedPermissions(
    packageName: String?,
    accessibilityComponent: String?,
    forceRestart: Boolean,
  ): Bundle = asShell {
    synchronized(permissionLock) {
      if (packageName != ownerPackage || accessibilityComponent != phoneControlAccessibilityComponent(ownerPackage)) {
        return@synchronized permissionGrantResult(false, false, "invalid_permission_target")
      }
      val command = permissionGrantCommand(ownerPackage, user, forceRestart = forceRestart)
      val (code, output) = runProcessOutput(PERMISSION_TIMEOUT_MS, "/system/bin/sh", "-c", command)
      if (code != 0 && output.isBlank()) return@synchronized permissionGrantResult(false, false)
      readPermissionGrant(context, ownerPackage, output)
    }
  }

  private inline fun owned(displayId: Int, action: OwnedDisplay.() -> Boolean): Boolean = asShell {
    val owned = synchronized(displays) {
      displays[displayId]?.takeIf { !releasing && it.display.display.isValid }
    } ?: return@asShell false
    owned.action()
  }

  private val windowManager by lazy {
    runCatching {
      Class.forName("android.view.IWindowManager\$Stub").getMethod("asInterface", IBinder::class.java)
        .invoke(null, systemServiceBinder("window"))
    }.getOrNull()
  }

  private fun systemServiceBinder(name: String): IBinder =
    Class.forName("android.os.ServiceManager").getMethod("getService", String::class.java)
      .invoke(null, name) as IBinder

  private fun runProcess(timeoutMs: Long, vararg arguments: String): Boolean =
    runProcessOutput(timeoutMs, false, *arguments).first == 0

  private fun runProcessOutput(
    timeoutMs: Long,
    vararg arguments: String,
  ): Pair<Int, String> = runProcessOutput(timeoutMs, false, *arguments)

  private fun runProcessOutput(
    timeoutMs: Long,
    allowDuringRelease: Boolean,
    vararg arguments: String,
  ): Pair<Int, String> = runCatching {
    val process = synchronized(runningCommands) {
      if (releasing && !allowDuringRelease) return -1 to ""
      ProcessBuilder(*arguments).redirectErrorStream(true).start().also { runningCommands.add(it) }
    }
    try {
      val finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)
      val output = if (finished) process.inputStream.bufferedReader().use { it.readText().take(MAX_CMD_OUTPUT) } else ""
      (if (finished) process.exitValue() else -1) to output
    } finally {
      synchronized(runningCommands) {
        runningCommands.remove(process)
        process.destroyForcibly()
      }
    }
  }.getOrDefault(-1 to "")

  companion object {
    private const val TAG = "CherryPhoneShell"
    private const val USER_RANGE = 100_000
    private const val MAX_TASKS = 100
    private const val MAX_CMD_OUTPUT = 64 * 1024
    private const val INJECT_MODE_ASYNC = 0
    private const val INJECT_MODE_WAIT_FOR_FINISH = 2
    private const val TAP_HOLD_MS = 45L
    private const val STROKE_MAX_POINTS = 1_024
    private const val STROKE_MAX_MS = 10_000L
    private const val TOUCH_MAX_POINTERS = 10
    private const val CLIP_OWNER = "expo.modules.phonecontrol.clipOwner"
    private const val SUPPRESS_CLIPBOARD_OVERLAY = "com.android.systemui.SUPPRESS_CLIPBOARD_OVERLAY"
    private const val START_TIMEOUT_MS = 5_000L
    private const val PERMISSION_TIMEOUT_MS = 8_000L
    private const val WINDOWING_MODE_FULLSCREEN = 1
    private const val ACTIVITY_TYPE_UNDEFINED = 0
    private const val ACTIVITY_TYPE_STANDARD = 1
    private const val VIRTUAL_DISPLAY_FLAG_SUPPORTS_TOUCH = 1 shl 6
    private const val VIRTUAL_DISPLAY_FLAG_ROTATES_WITH_CONTENT = 1 shl 7
    private const val VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL = 1 shl 8
    private const val VIRTUAL_DISPLAY_FLAG_TRUSTED = 1 shl 10
    private const val VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP = 1 shl 11
    private const val VIRTUAL_DISPLAY_FLAG_ALWAYS_UNLOCKED = 1 shl 12
    private const val VIRTUAL_DISPLAY_FLAG_TOUCH_FEEDBACK_DISABLED = 1 shl 13
    private const val VIRTUAL_DISPLAY_FLAG_OWN_FOCUS = 1 shl 14
    private const val VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED = 1 shl 16
    private const val DISPLAY_FLAG_OWN_FOCUS = 1 shl 11
    private const val DISPLAY_IME_POLICY_LOCAL = 0
    private const val DISPLAY_IME_POLICY_HIDE = 2
    private val MODE_PATTERN = Regex("[a-z_]+")
    private val TASK_INFO: Class<*> by lazy { Class.forName("android.app.TaskInfo") }
    private val ALLOWED_TOUCH_ACTIONS = setOf(
      MotionEvent.ACTION_DOWN,
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_MOVE,
      MotionEvent.ACTION_CANCEL,
      MotionEvent.ACTION_POINTER_DOWN,
      MotionEvent.ACTION_POINTER_UP,
    )
    private val supportedKeys = setOf(
      KeyEvent.KEYCODE_BACK,
      KeyEvent.KEYCODE_HOME,
      KeyEvent.KEYCODE_ENTER,
      KeyEvent.KEYCODE_NUMPAD_ENTER,
      KeyEvent.KEYCODE_SEARCH,
      KeyEvent.KEYCODE_DEL,
      KeyEvent.KEYCODE_FORWARD_DEL,
      KeyEvent.KEYCODE_TAB,
      KeyEvent.KEYCODE_ESCAPE,
      KeyEvent.KEYCODE_DPAD_UP,
      KeyEvent.KEYCODE_DPAD_DOWN,
      KeyEvent.KEYCODE_DPAD_LEFT,
      KeyEvent.KEYCODE_DPAD_RIGHT,
      KeyEvent.KEYCODE_DPAD_CENTER,
    )

    internal fun displayFlags(sdk: Int, trusted: Boolean): Int {
      var flags = DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or
        DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or
        VIRTUAL_DISPLAY_FLAG_SUPPORTS_TOUCH or
        VIRTUAL_DISPLAY_FLAG_ROTATES_WITH_CONTENT or
        VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL
      if (sdk >= Build.VERSION_CODES.TIRAMISU) {
        flags = flags or VIRTUAL_DISPLAY_FLAG_TOUCH_FEEDBACK_DISABLED
        if (trusted) {
          flags = flags or VIRTUAL_DISPLAY_FLAG_TRUSTED or
            VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP or
            VIRTUAL_DISPLAY_FLAG_ALWAYS_UNLOCKED
        }
      }
      if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && trusted) {
        flags = flags or VIRTUAL_DISPLAY_FLAG_OWN_FOCUS or VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED
      }
      return flags
    }
  }
}
