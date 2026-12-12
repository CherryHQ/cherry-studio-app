package expo.modules.phonecontrol

import android.app.KeyguardManager
import android.app.TaskInfo
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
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
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import android.view.InputDevice
import android.view.InputEvent
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.Surface
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

internal class PhoneControlShellService(
  private val context: Context,
  private val allowedUid: Int,
  private val ownerPackage: String,
) : IPhoneControlShell.Stub() {
  private data class OwnedDisplay(
    val display: VirtualDisplay,
    val surface: Surface,
    val width: Int,
    val height: Int,
    var imeIsolation: Boolean = false,
  ) {
    fun contains(x: Int, y: Int): Boolean = x in 0 until width && y in 0 until height
  }

  private val displayManager = context.getSystemService(DisplayManager::class.java)
  private val handler = Handler(Looper.getMainLooper())
  private val displays = mutableMapOf<Int, OwnedDisplay>()
  private val permissionLock = Any()
  private val user = allowedUid / 100_000
  private val runningCommands = mutableSetOf<java.lang.Process>()
  private data class SavedClip(val token: String, val original: ClipData?, val target: ComponentName)
  private var savedClip: SavedClip? = null // Guarded by displays.
  @Volatile private var releasing = false

  private inline fun <T> asShell(action: () -> T): T {
    if (Binder.getCallingUid() != allowedUid) throw SecurityException("Cherry UID required")
    val identity = Binder.clearCallingIdentity()
    try {
      return action()
    } finally {
      Binder.restoreCallingIdentity(identity)
    }
  }

  override fun getVersion(): Int = asShell { PhoneControlProtocol.VERSION }

  override fun getCapabilities(): Bundle = asShell {
    synchronized(displays) {
      val active = displays.values.firstOrNull()
      Bundle().apply {
        putInt("uid", Process.myUid())
        putInt("apiLevel", Build.VERSION.SDK_INT)
        putBoolean("supportsTrustedDisplay", Build.VERSION.SDK_INT >= 34 &&
          context.checkSelfPermission("android.permission.ADD_TRUSTED_DISPLAY") == PackageManager.PERMISSION_GRANTED)
        putBoolean("supportsImeIsolation", windowManager != null &&
          context.checkSelfPermission("android.permission.INTERNAL_SYSTEM_WINDOW") == PackageManager.PERMISSION_GRANTED)
        active?.let {
          putBoolean("independentFocus", (it.display.display.flags and DISPLAY_FLAG_OWN_FOCUS) != 0)
          putBoolean("imeIsolation", it.imeIsolation)
        }
      }
    }
  }

  override fun createDisplay(surface: Surface?, width: Int, height: Int, densityDpi: Int, trusted: Boolean): Int =
    asShell {
      synchronized(displays) {
        var retained = false
        try {
          if (releasing || displays.isNotEmpty() || surface == null || !surface.isValid ||
            width !in 1..4096 || height !in 1..4096 || densityDpi !in 72..1000) return@synchronized Display.INVALID_DISPLAY
          var displayId = Display.INVALID_DISPLAY
          val callback = object : VirtualDisplay.Callback() {
            override fun onStopped() {
              synchronized(displays) {
                val current = displays[displayId]
                if (current?.surface === surface) releaseDisplay(displayId)
              }
            }
          }
          val baseFlags = DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or
            DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL
          fun create(flags: Int): VirtualDisplay? = runCatching {
            displayManager.createVirtualDisplay(
              "Cherry Phone Control", width, height, densityDpi, surface, flags, callback, handler,
            )
          }.getOrNull()

          val trustedDisplay = if (trusted && Build.VERSION.SDK_INT >= 34) {
            create(baseFlags or VIRTUAL_DISPLAY_FLAG_TRUSTED or VIRTUAL_DISPLAY_FLAG_OWN_FOCUS or
              VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP or VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED)
          } else null
          val display = trustedDisplay ?: create(baseFlags) ?: return@synchronized Display.INVALID_DISPLAY
          displayId = display.display.displayId
          val owned = OwnedDisplay(display, surface, width, height)
          displays[displayId] = owned
          retained = true
          owned.imeIsolation = applyImePolicy(displayId, DISPLAY_IME_POLICY_HIDE)
          displayId
        } finally {
          if (!retained) surface?.release()
        }
      }
    }

  override fun destroyDisplay(displayId: Int) = asShell {
    synchronized(displays) { releaseDisplay(displayId) }
  }

  private var clientToken: IBinder? = null
  private val clientDeath = IBinder.DeathRecipient {
    try { releaseAll() } finally { exitProcess(0) }
  }

  fun watchClient(token: IBinder) {
    clientToken = token
    token.linkToDeath(clientDeath, 0)
  }

  override fun shutdown() = asShell {
    try {
      releaseAll()
    } finally {
      // The main loop starts after watchClient, even when reset races the initial handoff.
      handler.post {
        runCatching { clientToken?.unlinkToDeath(clientDeath, 0) }
        clientToken = null
        exitProcess(0)
      }
    }
  }

  private fun releaseAll() {
    synchronized(runningCommands) {
      releasing = true
      runningCommands.forEach { runCatching { it.destroyForcibly() } }
    }
    synchronized(displays) { displays.keys.toList().forEach(::releaseDisplay) }
  }

  private fun releaseDisplay(displayId: Int) {
    val owned = displays.remove(displayId) ?: return
    restoreClipboard()
    runCatching { owned.display.release() }
    owned.surface.release()
  }

  override fun launchApp(displayId: Int, packageName: String?, componentName: String?): Boolean = owned(displayId) {
    if (!allowedPackage(packageName) || componentName == null ||
      !PhoneControlProtocol.componentPattern.matches(componentName) ||
      componentName.substringBefore('/') != packageName) return@owned false
    startActivity(displayId, "-n", componentName)
  }

  override fun bringToFront(packageName: String?): Boolean = asShell {
    if (packageName == null || !allowedPackage(packageName)) return@asShell false
    startActivity(Display.DEFAULT_DISPLAY, "-p", packageName)
  }

  private val settingsPackage by lazy {
    Intent(Settings.ACTION_SETTINGS).resolveActivity(context.packageManager)?.packageName
  }

  private fun allowedPackage(packageName: String?): Boolean =
    packageName != null && PhoneControlProtocol.packagePattern.matches(packageName) &&
      packageName != ownerPackage && packageName != settingsPackage && !isProtectedPhoneControlPackage(packageName)

  private fun startActivity(displayId: Int, selector: String, target: String): Boolean =
    runProcess(START_TIMEOUT_MS, "/system/bin/am", "start", "--user", user.toString(), "--display",
      displayId.toString(), "-f", "0x10000000", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
      selector, target)

  private val taskManager by lazy {
    Class.forName("android.app.ActivityTaskManager").getMethod("getService").invoke(null)
  }
  private val rootTasksOnDisplay by lazy {
    Class.forName("android.app.IActivityTaskManager")
      .getMethod("getAllRootTaskInfosOnDisplay", Integer.TYPE)
  }

  private fun visibleComponent(displayId: Int): ComponentName? = runCatching {
    if (releasing || displays[displayId]?.display?.display?.isValid != true) return null
    val tasks = rootTasksOnDisplay.invoke(taskManager, displayId) as? List<*> ?: return null
    tasks.filterIsInstance<TaskInfo>().firstOrNull { it.javaClass.getField("visible").getBoolean(it) }?.topActivity
  }.getOrNull()

  override fun topPackage(displayId: Int): String? = asShell {
    synchronized(displays) { visibleComponent(displayId)?.packageName }
  }

  override fun topActivity(displayId: Int): String? = asShell {
    synchronized(displays) { visibleComponent(displayId)?.className }
  }

  private val clipboard by lazy { context.getSystemService(ClipboardManager::class.java) }
  private fun clipboardTarget(id: Int): ComponentName? {
    if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return null
    return visibleComponent(id)?.takeIf { allowedPackage(it.packageName) }
  }

  override fun setClipText(text: String?): Int = asShell {
    synchronized(displays) {
      val id = displays.keys.singleOrNull() ?: return@synchronized -1
      // The standalone shell context owns user 0's clipboard.
      if (user != Process.myUid() / 100_000 || text == null || text.length > 16_384 ||
        !restoreClipboard()) return@synchronized -1
      val target = clipboardTarget(id) ?: return@synchronized -1
      runCatching {
        val original = clipboard.primaryClip
        if (original != null && (original.itemCount != 1 ||
          original.getItemAt(0).text == null || original.getItemAt(0).uri != null ||
          original.getItemAt(0).intent != null)) return@synchronized -1
        val token = UUID.randomUUID().toString()
        val clip = ClipData.newPlainText("", text)
        clip.description.extras = PersistableBundle().apply {
          putString(CLIP_OWNER, token)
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
        if (saved.original == null) clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(saved.original)
      }
      savedClip = null
      true
    }.getOrDefault(false)
  }

  override fun injectCtrlKey(displayId: Int, keyCode: Int): Boolean = owned(displayId) {
    if (!(keyCode == KeyEvent.KEYCODE_A || keyCode == KeyEvent.KEYCODE_V)) return@owned false
    val target = clipboardTarget(displayId) ?: return@owned false
    if (keyCode == KeyEvent.KEYCODE_V) {
      val saved = savedClip ?: return@owned false
      if (saved.target != target || clipboard.primaryClipDescription?.extras?.getString(CLIP_OWNER) != saved.token) {
        return@owned false
      }
    }
    val manager: InputManager
    val inject: java.lang.reflect.Method
    val ctrlDown: KeyEvent
    val keyDown: KeyEvent
    val keyUp: KeyEvent
    val ctrlUp: KeyEvent
    try {
      manager = runCatching {
        InputManager::class.java.getMethod("getInstance").invoke(null) as InputManager
      }.getOrElse { checkNotNull(context.getSystemService(InputManager::class.java)) }
      inject = InputManager::class.java.getMethod("injectInputEvent", InputEvent::class.java, Integer.TYPE)
      val setDisplayId = InputEvent::class.java.getMethod("setDisplayId", Integer.TYPE)
      val ctrl = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
      val downTime = SystemClock.uptimeMillis()
      fun key(action: Int, code: Int, metaState: Int): KeyEvent =
        KeyEvent(downTime, SystemClock.uptimeMillis(), action, code, 0, metaState,
          KeyCharacterMap.VIRTUAL_KEYBOARD, 0, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD)
          .also { setDisplayId.invoke(it, displayId) }

      ctrlDown = key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_CTRL_LEFT, ctrl)
      keyDown = key(KeyEvent.ACTION_DOWN, keyCode, ctrl)
      keyUp = key(KeyEvent.ACTION_UP, keyCode, ctrl)
      ctrlUp = key(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_CTRL_LEFT, 0)
    } catch (_: Exception) {
      return@owned input(displayId, 3_000, "keycombination", KeyEvent.KEYCODE_CTRL_LEFT.toString(), keyCode.toString())
    }

    // After dispatch starts, release the keys even on failure and never replay an uncertain paste.
    fun send(event: KeyEvent): Boolean = runCatching {
      inject.invoke(manager, event, INJECT_INPUT_EVENT_MODE_WAIT_FOR_FINISH) == true
    }.getOrDefault(false)
    val pressed = send(ctrlDown)
    val sent = pressed && send(keyDown)
    val released = pressed && send(keyUp)
    val ctrlReleased = send(ctrlUp)
    sent && released && ctrlReleased
  }

  override fun injectTap(displayId: Int, x: Int, y: Int): Boolean = owned(displayId) {
    contains(x, y) && input(displayId, 3_000, "tap", x.toString(), y.toString())
  }

  override fun injectSwipe(displayId: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean =
    owned(displayId) {
      durationMs in 1..5_000 && contains(x1, y1) && contains(x2, y2) &&
        input(displayId, durationMs + 2_000L, "swipe", x1.toString(), y1.toString(),
          x2.toString(), y2.toString(), durationMs.toString())
    }

  override fun injectKey(displayId: Int, keyCode: Int): Boolean = owned(displayId) {
    keyCode in supportedKeys && input(displayId, 3_000, "keyevent", keyCode.toString())
  }

  private fun input(displayId: Int, timeoutMs: Long, vararg args: String): Boolean =
    runProcess(timeoutMs, "/system/bin/input", "-d", displayId.toString(), *args)

  override fun setImePolicy(displayId: Int, policy: Int): Boolean = owned(displayId) {
    if (policy != DISPLAY_IME_POLICY_HIDE) return@owned false
    imeIsolation = applyImePolicy(displayId, policy)
    imeIsolation
  }

  private fun applyImePolicy(displayId: Int, policy: Int): Boolean = runCatching {
    val manager = windowManager ?: return false
    val api = Class.forName("android.view.IWindowManager")
    api.getMethod("setDisplayImePolicy", Integer.TYPE, Integer.TYPE).invoke(manager, displayId, policy)
    api.getMethod("getDisplayImePolicy", Integer.TYPE).invoke(manager, displayId) == policy
  }.getOrDefault(false)

  override fun pokeDisplay(displayId: Int): Boolean = owned(displayId) {
    if (context.checkSelfPermission("android.permission.USER_ACTIVITY") != PackageManager.PERMISSION_GRANTED &&
      context.checkSelfPermission("android.permission.DEVICE_POWER") != PackageManager.PERMISSION_GRANTED) return@owned false
    val at = SystemClock.uptimeMillis()
    runCatching {
      val api = Class.forName("android.os.IPowerManager")
      val binder = systemServiceBinder("power")
      val power = Class.forName("android.os.IPowerManager\$Stub").getMethod("asInterface", IBinder::class.java)
        .invoke(null, binder)
      api.getMethod("userActivity", Integer.TYPE, java.lang.Long.TYPE, Integer.TYPE, Integer.TYPE)
        .invoke(power, displayId, at, 0, 0)
    }.recoverCatching {
      val power = context.createDisplayContext(display.display).getSystemService(PowerManager::class.java)
      PowerManager::class.java.getMethod("userActivity", java.lang.Long.TYPE, Integer.TYPE, Integer.TYPE)
        .invoke(power, at, 0, 0)
    }.isSuccess
  }

  override fun grantRecommendedPermissions(packageName: String?, accessibilityComponent: String?): Bundle = asShell {
    synchronized(permissionLock) {
      if (packageName != ownerPackage || accessibilityComponent != phoneControlAccessibilityComponent(ownerPackage)) {
        return@synchronized permissionGrantResult(false, false, "invalid_permission_target")
      }
      val command = permissionGrantCommand(ownerPackage, user)
      val process = runCatching {
        ProcessBuilder("/system/bin/sh", "-c", command).redirectError(File("/dev/null")).start()
      }.getOrNull() ?: return@synchronized permissionGrantResult(false, false)
      try {
        if (!process.waitFor(START_TIMEOUT_MS, TimeUnit.MILLISECONDS)) return@synchronized permissionGrantResult(false, false)
        val output = process.inputStream.bufferedReader().use { it.readText() }
        readPermissionGrant(context, ownerPackage, output)
      } finally {
        process.destroyForcibly()
      }
    }
  }

  private inline fun owned(displayId: Int, action: OwnedDisplay.() -> Boolean): Boolean = asShell {
    synchronized(displays) {
      val display = displays[displayId] ?: return@synchronized false
      !releasing && display.display.display.isValid && display.action()
    }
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

  private fun runProcess(timeoutMs: Long, vararg arguments: String): Boolean = runCatching {
    val process = synchronized(runningCommands) {
      if (releasing) return false
      ProcessBuilder(*arguments).redirectErrorStream(true).redirectOutput(File("/dev/null")).start()
        .also { runningCommands.add(it) }
    }
    try {
      process.waitFor(timeoutMs, TimeUnit.MILLISECONDS) && process.exitValue() == 0
    } finally {
      synchronized(runningCommands) {
        runningCommands.remove(process)
        process.destroyForcibly()
      }
    }
  }.getOrDefault(false)

  companion object {
    private const val INJECT_INPUT_EVENT_MODE_WAIT_FOR_FINISH = 2
    private const val CLIP_OWNER = "expo.modules.phonecontrol.clipOwner"
    private const val START_TIMEOUT_MS = 5_000L
    // Platform flags omitted from the public SDK. Display.flags uses a different bit layout.
    private const val VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL = 1 shl 8
    private const val VIRTUAL_DISPLAY_FLAG_TRUSTED = 1 shl 10
    private const val VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP = 1 shl 11
    private const val VIRTUAL_DISPLAY_FLAG_OWN_FOCUS = 1 shl 14
    private const val VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED = 1 shl 16
    private const val DISPLAY_FLAG_OWN_FOCUS = 1 shl 11
    private const val DISPLAY_IME_POLICY_HIDE = 2
    private val supportedKeys = setOf(KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_HOME)
  }
}
