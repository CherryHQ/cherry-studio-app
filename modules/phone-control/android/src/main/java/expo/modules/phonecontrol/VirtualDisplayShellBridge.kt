package expo.modules.phonecontrol

import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Display
import android.view.KeyEvent
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.AdbAuthenticationFailedException
import io.github.muntashirakon.adb.AdbPairingRequiredException
import io.github.muntashirakon.adb.AdbStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.DataInputStream
import java.io.EOFException
import java.net.ConnectException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.NoRouteToHostException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException
import kotlin.coroutines.resume

/** Process-scoped host so guided pairing, persistent shell bridge, and watchdog survive RN Activity reloads. */
internal object PhoneControlBridgeHost {
  val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val statusListeners = CopyOnWriteArraySet<(Map<String, Any>) -> Unit>()
  @Volatile private var instance: VirtualDisplayShellBridge? = null

  fun getOrCreate(context: Context): VirtualDisplayShellBridge {
    val existing = instance
    if (existing != null) return existing
    return synchronized(this) {
      instance ?: VirtualDisplayShellBridge(context.applicationContext, scope) { payload ->
        for (listener in statusListeners) runCatching { listener(payload) }
      }.also { bridge ->
        instance = bridge
        PhoneControlDisplayRegistry.setInputTarget(bridge)
      }
    }
  }

  fun addPairingListener(listener: (Map<String, Any>) -> Unit) {
    statusListeners.add(listener)
  }

  fun removePairingListener(listener: (Map<String, Any>) -> Unit) {
    statusListeners.remove(listener)
  }
}

@Suppress("DEPRECATION") // NSD resolveService and real display dimensions work on all supported APIs.
internal class VirtualDisplayShellBridge(
  private val context: Context,
  private val scope: CoroutineScope,
  private val emitPairingStatus: (Map<String, Any>) -> Unit,
) : PhoneControlDisplayRegistry.DirectInputTarget {
  private val app = context.applicationContext
  private val displayManager = app.getSystemService(DisplayManager::class.java)
  private val oemSetup = AndroidOemSetup(app)
  private val handler = Handler(Looper.getMainLooper())
  private val pairingPreferences = app.getSharedPreferences("phone_control_pairing", Context.MODE_PRIVATE)
  private val identity = LocalAdbKeyStore(app)
  private val displayLifecycle = Mutex()
  @Volatile private var activeDisplay: AgentDisplay? = null
  private var generation = 0L
  @Volatile private var freshAfterMs: Long? = null
  @Volatile private var framePackage: String? = null
  @Volatile private var framesRedacted = false
  private val discoveryLock = Mutex()
  private val connectionLock = Mutex()
  @Volatile private var nextReconnectAt = 0L
  @Volatile private var pairing = false
  internal val isPaired: Boolean get() = identity.hasIdentity && pairingPreferences.getBoolean("paired", false)
  internal val isBootRestoreEnabled: Boolean
    get() = pairingPreferences.getBoolean("boot_restore_enabled", false)

  fun setBootRestoreEnabled(enabled: Boolean) {
    pairingPreferences.edit().putBoolean("boot_restore_enabled", enabled).apply()
  }

  internal fun isWifiConnected(): Boolean = oemSetup.isWifiConnected()
  private var guidedPairing: PhoneControlPairingNotifier? = null
  private var settingsOpened = false
  private var watchdogJob: Job? = null
  private var adb: LocalAdbClient? = null // Guarded by adbLock.

  private val autoOn = WirelessDebuggingAutoOn(
    canWrite = { hasWriteSecureSettings(app) },
    read = { oemSetup.isWirelessDebuggingEnabled() },
    write = {
      runCatching {
        Settings.Global.putInt(app.contentResolver, "adb_wifi_enabled", 1)
      }.getOrDefault(false)
    },
  )

  private val adbWifiObserver = object : ContentObserver(handler) {
    override fun onChange(selfChange: Boolean) {
      if (autoOn.writing) return
      if (oemSetup.isWirelessDebuggingEnabled() == true) {
        autoOn.reset()
        nextReconnectAt = 0L
        triggerWatchdogReconnect()
      }
    }
  }

  private val wifiCallback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      autoOn.reset()
      nextReconnectAt = 0L
      triggerWatchdogReconnect()
    }
  }

  init {
    HelperHub.init(app)
    scope.launch {
      HelperHub.connections.collect { shell ->
        if (shell != null) {
          autoOn.reset()
          nextReconnectAt = 0L
          withContext(Dispatchers.IO) { HelperHub.writeUsbStartScript(app) }
        }
        val active = activeDisplay ?: return@collect
        if (!sameHelper(active.owner, shell)) destroy(active)
      }
    }
    registerWatchers()
  }

  private fun registerWatchers() {
    if (Build.VERSION.SDK_INT < 31) return
    runCatching {
      val uri = Settings.Global.getUriFor("adb_wifi_enabled")
      if (uri != null) app.contentResolver.registerContentObserver(uri, false, adbWifiObserver)
    }
    runCatching {
      val cm = app.getSystemService(ConnectivityManager::class.java) ?: return@runCatching
      val req = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
      cm.registerNetworkCallback(req, wifiCallback)
    }
  }

  private fun triggerWatchdogReconnect() {
    handler.post {
      if (!isPaired || pairing || HelperHub.shell != null || !supportsVirtualDisplay) return@post
      if (watchdogJob?.isActive == true) return@post
      watchdogJob = scope.launch {
        delay(400L)
        if (isPaired && !pairing && HelperHub.shell == null) {
          reconnectHelperIfPaired()
        }
      }
    }
  }

  val displayId: Int?
    get() = activeDisplay?.takeIf { sameHelper(it.owner, HelperHub.shell) }?.id?.takeIf {
      displayManager.getDisplay(it)?.isValid == true
    }

  val supportsVirtualDisplay: Boolean
    get() = Build.VERSION.SDK_INT >= 31 &&
      app.packageManager.hasSystemFeature(PackageManager.FEATURE_ACTIVITIES_ON_SECONDARY_DISPLAYS)

  suspend fun helperCapabilities(): Bundle? = callHelper<Bundle?>(HelperHub.shell, null) { shell ->
    if (shell.version != PhoneControlProtocol.VERSION) return@callHelper null
    shell.capabilities?.takeIf { it.getInt("uid") == Process.SHELL_UID && sameHelper(shell, HelperHub.shell) }
  }

  fun status(): Map<String, Any?> {
    val id = displayId
    return mapOf(
      "displayId" to id,
      "independentFocusSupported" to (id != null && activeDisplay?.independentFocus == true),
      "imeIsolationSupported" to (id != null && activeDisplay?.imeIsolation == true),
    )
  }

  fun size(displayId: Int): Point? {
    val active = activeDisplay?.takeIf { it.id == displayId }
    if (active != null) {
      val (w, h) = active.logicalSize()
      if (w > 0 && h > 0) return Point(w, h)
    }
    return displayManager.getDisplay(displayId)?.let { display -> Point().also(display::getRealSize) }
  }

  fun latestLumaGrid(id: Int): IntArray? = activeDisplay?.takeIf { it.id == id }?.latestLumaGrid()

  suspend fun create(options: Map<String, Any?>): Map<String, Any?> {
    if (!supportsVirtualDisplay || pairing) return status()
    return createDisplay(options)
  }

  private suspend fun createDisplay(options: Map<String, Any?>): Map<String, Any?> = displayLifecycle.withLock {
    val shell = HelperHub.shell ?: return@withLock status()
    if (displayId != null || pairing) return@withLock status()
    destroyLocked()
    val defaultSize = size(Display.DEFAULT_DISPLAY) ?: return@withLock status()
    val width = (options["width"] as? Number)?.toInt() ?: defaultSize.x
    val height = (options["height"] as? Number)?.toInt() ?: defaultSize.y
    val density = (options["densityDpi"] as? Number)?.toInt() ?: app.resources.displayMetrics.densityDpi
    if (width !in 1..4096 || height !in 1..4096 || density !in 72..1000) return@withLock status()

    val target = runCatching { AgentDisplay(displayManager, shell, width, height, ++generation) }.getOrNull()
      ?: return@withLock status()
    var retained = false
    try {
      val created = callHelper(shell, false) { target.create(density, trusted = true) }
      if (created && sameHelper(shell, HelperHub.shell)) {
        activeDisplay = target
        retained = true
      }
    } finally {
      if (!retained) release(target)
    }
    status()
  }

  suspend fun resizeDisplay(id: Int, width: Int, height: Int, dpi: Int): Boolean = displayLifecycle.withLock {
    val target = activeDisplay?.takeIf { it.id == id && id == displayId } ?: return@withLock false
    withContext(Dispatchers.IO) { target.resize(width, height, dpi) }
  }

  suspend fun destroy() = displayLifecycle.withLock { destroyLocked() }

  private suspend fun destroy(expected: AgentDisplay) = displayLifecycle.withLock {
    if (activeDisplay === expected) destroyLocked()
  }

  private suspend fun destroyLocked() {
    val active = activeDisplay
    activeDisplay = null
    freshAfterMs = null
    framePackage = null
    framesRedacted = false
    PhoneControlAccessibilityService.watchedVirtualPackage = null
    if (active != null) {
      PhoneControlAccessibilityService.instance?.forgetDisplay(active.id)
      release(active)
    }
  }

  private suspend fun release(display: AgentDisplay) {
    display.close()
    if (display.id > 0) withContext(NonCancellable) {
      callHelper(display.owner, Unit) { it.destroyDisplay(display.id) }
    }
  }

  fun invalidateFrames(id: Int, redact: Boolean = false) {
    val target = activeDisplay?.takeIf { it.id == id } ?: return
    if (redact) {
      framesRedacted = true
      target.setRedacted(true)
      target.invalidate(clearPreview = true)
    } else {
      target.invalidate(clearPreview = false)
    }
  }

  fun setDisplayRedacted(id: Int, redacted: Boolean) {
    val target = activeDisplay?.takeIf { it.id == id } ?: return
    framesRedacted = redacted
    target.setRedacted(redacted)
    if (redacted) target.invalidate(clearPreview = true)
  }

  fun observeFramePackage(id: Int, owner: String) {
    val target = activeDisplay?.takeIf { it.id == id } ?: return
    if (framesRedacted || (framePackage != null && framePackage != owner)) {
      requestFreshFrame(id)
    }
    framePackage = owner
    framesRedacted = false
    target.setRedacted(false)
  }

  fun requestFreshFrame(id: Int) {
    val target = activeDisplay?.takeIf { it.id == id && id == displayId } ?: return
    target.invalidate(clearPreview = false)
    target.discardPendingImages()
    freshAfterMs = SystemClock.elapsedRealtime() + 1L
  }

  suspend fun capture(id: Int, windowSinceMs: Long): PhoneControlScreenshot? {
    val target = activeDisplay?.takeIf { it.id == id && id == displayId } ?: return null
    val threshold = freshAfterMs
    val frame = target.capture(threshold, windowSinceMs) ?: return null
    if (target !== activeDisplay || id != displayId || framesRedacted || freshAfterMs != threshold) return null
    freshAfterMs = null
    return frame
  }

  suspend fun launch(intent: Intent, requestedDisplay: Int, activityContext: Context): Boolean {
    if (requestedDisplay == Display.DEFAULT_DISPLAY) {
      return runCatching {
        activityContext.startActivity(intent, ActivityOptions.makeBasic().setLaunchDisplayId(requestedDisplay).toBundle())
        true
      }.getOrDefault(false)
    }
    val target = activeDisplay?.takeIf { it.id == requestedDisplay && displayId == requestedDisplay } ?: return false
    val component = intent.component ?: return false
    target.invalidate(clearPreview = false)
    return onDisplay(requestedDisplay) {
      it.launchApp(requestedDisplay, component.packageName, component.flattenToShortString())
    }
  }

  suspend fun bringToFront(packageName: String): Boolean =
    callHelper(HelperHub.shell, false) { it.bringToFront(packageName) }

  suspend fun moveTask(taskId: Int, targetDisplayId: Int): Boolean =
    callHelper(HelperHub.shell, false) { it.moveTask(taskId, targetDisplayId) }

  suspend fun topTaskId(displayId: Int): Int =
    callHelper(HelperHub.shell, -1) { it.topTaskId(displayId) }

  suspend fun watchMainScreen(windowMs: Int): Int =
    callHelper(HelperHub.shell, -1) { it.watchMainScreen(windowMs) }

  suspend fun mainScreenArrivals(sinceUptimeMs: Long): Bundle? =
    callHelper<Bundle?>(HelperHub.shell, null) { it.mainScreenArrivals(sinceUptimeMs) }

  suspend fun setAudioMuted(packageName: String, muted: Boolean): Boolean =
    callHelper(HelperHub.shell, false) { it.setAudioMuted(packageName, muted) }

  override suspend fun injectTouchEvent(
    displayId: Int,
    action: Int,
    downTime: Long,
    eventTime: Long,
    pointerIds: IntArray,
    xs: FloatArray,
    ys: FloatArray,
  ): Boolean {
    val target = activeDisplay?.takeIf { it.id == displayId && this.displayId == displayId } ?: return false
    return callHelper(target.owner, false) {
      it.injectTouchEvent(displayId, action, downTime, eventTime, pointerIds, xs, ys)
    }
  }

  override suspend fun sendTap(displayId: Int, x: Int, y: Int): Boolean = onDisplay(displayId) { it.injectTap(displayId, x, y) }

  override suspend fun sendSwipe(displayId: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean =
    onDisplay(displayId) { it.injectSwipe(displayId, x1, y1, x2, y2, durationMs) }

  suspend fun sendKey(id: Int, keyCode: Int): Boolean = onDisplay(id) { it.injectKey(id, keyCode) }

  suspend fun sendBack(id: Int): Boolean = sendKey(id, KeyEvent.KEYCODE_BACK)

  suspend fun sendHome(id: Int): Boolean = sendKey(id, KeyEvent.KEYCODE_HOME)

  suspend fun topPackage(id: Int): String? {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return null
    return callHelper<String?>(target.owner, null) { it.topPackage(id) }
      ?.takeIf { activeDisplay === target && displayId == id }
  }

  suspend fun topActivity(id: Int): String? {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return null
    return callHelper<String?>(target.owner, null) { it.topActivity(id) }
      ?.takeIf { activeDisplay === target && displayId == id }
  }

  suspend fun inputTextViaClipboard(
    id: Int, text: String, expectedPackage: String, safeToType: () -> Boolean, replaceExisting: Boolean = true,
  ): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    if (text.length > 16_384 || topPackage(id) != expectedPackage || !safeToType()) return false
    var pasted: Boolean
    var restored: Boolean
    try {
      if (callHelper(target.owner, -1) { it.setClipText(text) } != 0) return false
      delay(80)
      if (topPackage(id) != expectedPackage || !safeToType()) return false
      // Select existing text with Ctrl+A before pasting so replacement semantics match ACTION_SET_TEXT.
      if (replaceExisting) {
        onDisplay(id) { it.injectCtrlKey(id, KeyEvent.KEYCODE_A) }
        delay(50)
      }
      pasted = onDisplay(id) { it.injectCtrlKey(id, KeyEvent.KEYCODE_V) }
      if (pasted) delay(150)
    } finally {
      restored = withContext(NonCancellable) { callHelper(target.owner, false) { it.restoreClip() } }
    }
    return pasted && restored
  }

  suspend fun clearTextOnDisplay(id: Int): Boolean {
    val selected = onDisplay(id) { it.injectCtrlKey(id, KeyEvent.KEYCODE_A) }
    if (selected) delay(40)
    return onDisplay(id) { it.injectKey(id, KeyEvent.KEYCODE_DEL) }
  }

  private suspend fun onDisplay(id: Int, call: (IPhoneControlShell) -> Boolean): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    try {
      return callHelper(target.owner, false, call)
    } finally {
      if (activeDisplay === target) requestFreshFrame(id)
    }
  }

  private suspend fun <T> callHelper(shell: IPhoneControlShell?, fallback: T, block: (IPhoneControlShell) -> T): T =
    withContext(Dispatchers.IO) {
      if (shell == null || !shell.asBinder().isBinderAlive) return@withContext fallback
      runCatching { block(shell) }.getOrDefault(fallback)
    }

  private fun sameHelper(a: IPhoneControlShell?, b: IPhoneControlShell?): Boolean =
    a?.asBinder() == b?.asBinder()

  fun getHelperLaunchCommand(): String? {
    if (Build.VERSION.SDK_INT < 31) return null
    HelperHub.writeUsbStartScript(app)?.let { return it }
    val nonce = HelperHub.issueNonce()
    return runCatching { HelperHub.buildHelperLaunchCommand(app, nonce).usb }.getOrElse {
      HelperHub.revokeNonce(nonce)
      null
    }
  }

  suspend fun grantRecommendedPermissions(forceRestart: Boolean = PhoneControlAccessibilityService.instance == null): Bundle {
    val packageName = app.packageName
    val shouldRestart = forceRestart && PhoneControlAccessibilityService.instance == null
    val result = callHelper<Bundle?>(HelperHub.shell, null) {
      it.grantRecommendedPermissions(packageName, phoneControlAccessibilityComponent(packageName), shouldRestart)
    }
    if (result != null) return result
    if (pairing) return permissionGrantResult(false, false, "shell_grant_unavailable")
    val script = permissionGrantCommand(packageName, Process.myUid() / 100_000, forceRestart = shouldRestart)
    val output = runAdbIo<String?>(null, timeoutMs = 8_000, requireConnection = true) { client ->
      client.openStream("shell,v2,raw:$script").use { stream ->
        val input = DataInputStream(stream.openInputStream())
        val output = StringBuilder()
        var remaining = MAX_SHELL_OUTPUT
        while (remaining > 5) {
          val channel = input.readUnsignedByte()
          val length = Integer.reverseBytes(input.readInt())
          if (length !in 0..remaining - 5) return@use null
          val buffer = ByteArray(length)
          input.readFully(buffer)
          if (channel == SHELL_EXIT) return@use output.toString()
          if (channel == SHELL_STDOUT) output.append(String(buffer, Charsets.UTF_8))
          remaining -= length + 5
        }
        null
      }
    } ?: return permissionGrantResult(false, false, "shell_grant_unavailable")
    return readPermissionGrant(app, packageName, output)
  }

  suspend fun startGuidedPairing(): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    stopGuidedPairing(emitIdle = false)
    if (pairing) return false
    settingsOpened = false
    guidedPairing = PhoneControlPairingNotifier(app, this, scope, emitPairingStatus).also { it.start() }
    return true
  }

  suspend fun prepareWirelessSettings() {
    if (guidedPairing?.accepting != true) return
    if (settingsOpened) startGuidedPairing()
    settingsOpened = true
  }

  suspend fun stopGuidedPairing(emitIdle: Boolean = true) {
    val jobs = guidedPairing?.stop(emitIdle)
    guidedPairing = null
    settingsOpened = false
    jobs?.joinAll()
  }

  suspend fun discoverPairingEndpoints(): List<AdbEndpoint> = discoverLocalEndpoints(PAIRING_SERVICE, 180_000)

  suspend fun waitForPairingDialog(): Boolean = discoverPairingEndpoints().isNotEmpty()

  private enum class PairOutcome { PAIRED, UNREACHABLE, REJECTED }

  private suspend fun pairEndpoint(endpoint: AdbEndpoint, code: String): PairOutcome =
    runAdbIo(PairOutcome.UNREACHABLE, timeoutMs = 10_000, freshClient = true, forPairing = true) { client ->
      try {
        client.setHostAddress(endpoint.host)
        if (client.pair(endpoint.host, endpoint.port, code)) PairOutcome.PAIRED else PairOutcome.REJECTED
      } catch (error: Exception) {
        val cause = error.cause ?: error
        val msg = (error.message.orEmpty() + " " + cause.message.orEmpty()).lowercase()
        when {
          error is ConnectException || error is NoRouteToHostException || error is SocketTimeoutException ||
            error is SocketException || error is EOFException ||
            cause is ConnectException || cause is NoRouteToHostException || cause is SocketTimeoutException ||
            cause is SocketException || cause is EOFException -> {
            Log.w(TAG, "Pairing endpoint ${endpoint.host}:${endpoint.port} unreachable/closed: ${error.javaClass.simpleName}")
            PairOutcome.UNREACHABLE
          }
          msg.contains("spake") || msg.contains("wrong") || msg.contains("bad") || msg.contains("auth") ||
            msg.contains("decrypt") || msg.contains("tag mismatch") || error is SSLException -> {
            Log.w(TAG, "Pairing endpoint ${endpoint.host}:${endpoint.port} rejected code: ${error.javaClass.simpleName}")
            PairOutcome.REJECTED
          }
          else -> {
            Log.w(TAG, "Pairing endpoint ${endpoint.host}:${endpoint.port} failed: ${error.javaClass.simpleName}: ${error.message}")
            PairOutcome.UNREACHABLE
          }
        }
      }
    }

  suspend fun pairAndConnect(
    code: String?,
    requestedPairingPort: Int?,
    requestedConnectPort: Int?,
    resetPairing: Boolean,
    observedPairingEndpoints: List<AdbEndpoint> = emptyList(),
    method: String = "manual_code",
    onConnecting: () -> Unit = {},
  ): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 30) return pairingResult(false, false, "wireless_debugging_unsupported")
    if (pairing) return pairingResult(false, false, "pairing_in_progress")
    val normalizedCode = if (code != null) PhoneControlPairingNotifier.normalizePairingCode(code) else null
    if (code != null && normalizedCode == null) return pairingResult(false, false, "invalid_pairing_code")
    if (requestedPairingPort != null && requestedPairingPort !in 1..65535) {
      return pairingResult(false, false, "invalid_pairing_port")
    }
    if (requestedConnectPort != null && requestedConnectPort !in 1..65535) {
      return pairingResult(false, false, "invalid_connect_port")
    }

    pairing = true
    try {
      return connectionLock.withLock {
        if (resetPairing && !clearPairing()) return@withLock pairingResult(false, false, "pairing_reset_failed")
        if (!resetPairing && normalizedCode == null && requestedConnectPort == null) {
          if (helperCapabilities() != null) {
            return@withLock pairingResult(isPaired, true, method = "existing_shell")
          }
          if (isPaired && runAdbIo(false, requireConnection = true) { true }) {
            return@withLock afterAdbConnect("existing_shell")
          }
        }
        if (!isPaired && normalizedCode == null && requestedConnectPort == null) {
          return@withLock pairingResult(false, false, "manual_pairing_required")
        }
        val effectiveMethod = if (normalizedCode == null) "existing_shell" else method
        if (normalizedCode != null) {
          val requestedEndpoints = requestedPairingPort?.let { port ->
            LocalAdbPortProbe.localHosts(app).map { AdbEndpoint(it, port) }
          }.orEmpty()
          val initialEndpoints = (requestedEndpoints + observedPairingEndpoints).distinct()
          val tried = mutableSetOf<AdbEndpoint>()
          var paired = false
          var rejected = false
          suspend fun tryEndpoints(endpoints: List<AdbEndpoint>): Boolean {
            for (ep in endpoints) {
              if (!tried.add(ep)) continue
              when (pairEndpoint(ep, normalizedCode)) {
                PairOutcome.PAIRED -> {
                  paired = true
                  return true
                }
                PairOutcome.REJECTED -> {
                  rejected = true
                  return false
                }
                PairOutcome.UNREACHABLE -> Unit
              }
            }
            return false
          }
          tryEndpoints(initialEndpoints)
          if (!paired && !rejected && requestedPairingPort == null) {
            val discovered = discoverLocalEndpoints(PAIRING_SERVICE, 4_500)
            tryEndpoints(discovered)
          }
          if (!paired) {
            val reason = if (rejected) "pairing_failed" else "pairing_service_unavailable"
            return@withLock pairingResult(false, false, reason, effectiveMethod)
          }
          pairingPreferences.edit().putBoolean("paired", true).commit()
          Log.i(TAG, "Wireless ADB pairing succeeded ($effectiveMethod)")
        }
        onConnecting()
        if (!oemSetup.isWifiConnected() && requestedConnectPort == null) {
          return@withLock pairingResult(isPaired, false, "wifi_disconnected", effectiveMethod)
        }
        if (oemSetup.isWirelessDebuggingEnabled() == false && requestedConnectPort == null) {
          if (!autoOn.ensureEnabled(oemSetup.isWifiConnected())) {
            return@withLock pairingResult(isPaired, false, "wireless_debugging_off", effectiveMethod)
          }
        }
        when (connectCandidates(requestedConnectPort, 3_500)) {
          ShellConnection.CONNECTED -> afterAdbConnect(effectiveMethod)
          ShellConnection.KEY_UNREADABLE -> pairingResult(false, false, "pairing_key_unreadable", effectiveMethod)
          ShellConnection.UNAUTHORIZED -> pairingResult(isPaired, false, "pairing_unauthorized", effectiveMethod)
          ShellConnection.UNAVAILABLE -> pairingResult(isPaired, false, "connect_service_unavailable", effectiveMethod)
          ShellConnection.FAILED -> pairingResult(isPaired, false, "shell_connection_failed", effectiveMethod)
        }
      }
    } finally {
      pairing = false
    }
  }

  private suspend fun connectCandidates(
    requestedConnectPort: Int?,
    discoveryMs: Long,
    alreadyAuthenticated: Boolean = false,
  ): ShellConnection {
    val paired = isPaired
    val attempted = mutableSetOf<AdbEndpoint>()
    var unauthorized = false
    var keyUnreadable = false

    suspend fun attempt(endpoints: List<AdbEndpoint>): Boolean {
      for (ep in endpoints) {
        if (!attempted.add(ep)) continue
        var result = connectShell(ep, paired)
        if ((result == ShellConnection.UNAUTHORIZED || result == ShellConnection.FAILED)) {
          delay(TLS_RETRY_DELAY_MS)
          result = connectShell(ep, paired)
        }
        when (result) {
          ShellConnection.CONNECTED -> {
            pairingPreferences.edit()
              .putBoolean("paired", true)
              .putString("lastConnectHost", ep.host)
              .putInt("lastConnectPort", ep.port)
              .apply()
            Log.i(TAG, "Connected to wireless ADB on ${ep.host}:${ep.port}")
            return true
          }
          ShellConnection.KEY_UNREADABLE -> {
            keyUnreadable = true
            return false
          }
          ShellConnection.UNAUTHORIZED -> unauthorized = true
          else -> Unit
        }
      }
      return false
    }

    if (requestedConnectPort != null) {
      val explicit = LocalAdbPortProbe.localHosts(app).map { AdbEndpoint(it, requestedConnectPort) }
      if (attempt(explicit)) return ShellConnection.CONNECTED
      if (keyUnreadable) return ShellConnection.KEY_UNREADABLE
    }
    if (paired) {
      val lastHost = pairingPreferences.getString("lastConnectHost", LOOPBACK) ?: LOOPBACK
      val lastPort = pairingPreferences.getInt("lastConnectPort", 0)
      if (lastPort in 1..65535) {
        val lastCandidates = listOf(AdbEndpoint(lastHost, lastPort), AdbEndpoint(LOOPBACK, lastPort)).distinct()
        if (attempt(lastCandidates)) return ShellConnection.CONNECTED
        if (keyUnreadable) return ShellConnection.KEY_UNREADABLE
      }
    }
    val published = LocalAdbPortProbe.findConnectEndpoint(app, attempted)
    if (published != null && attempt(listOf(published))) return ShellConnection.CONNECTED
    if (keyUnreadable) return ShellConnection.KEY_UNREADABLE

    val discovered = discoverLocalEndpoints(CONNECT_SERVICE, discoveryMs)
    if (attempt(discovered)) return ShellConnection.CONNECTED
    if (keyUnreadable) return ShellConnection.KEY_UNREADABLE

    if (paired && oemSetup.isWifiConnected() && oemSetup.isWirelessDebuggingEnabled() != false) {
      val scanned = LocalAdbPortProbe.scanLocalConnectEndpoints(app, attempted)
      if (scanned.isNotEmpty() && attempt(scanned)) return ShellConnection.CONNECTED
      if (keyUnreadable) return ShellConnection.KEY_UNREADABLE
    }
    if (alreadyAuthenticated) return ShellConnection.FAILED
    // Never wipe pairingPreferences("paired") on transient UNAUTHORIZED — user can re-enable wireless debugging without losing pairing state.
    if (unauthorized) return ShellConnection.UNAUTHORIZED
    return if (attempted.isEmpty()) ShellConnection.UNAVAILABLE else ShellConnection.FAILED
  }

  private suspend fun afterAdbConnect(method: String): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 31) return pairingResult(true, true, method = method)
    val attached = helperCapabilities() != null || reconnectHelperIfPairedLocked(adbConnected = true)
    if (attached) {
      // Quietly grant WRITE_SECURE_SETTINGS and ensure battery whitelist once shell is alive
      // without killing a healthy running AccessibilityService.
      scope.launch(Dispatchers.IO) {
        runCatching { grantRecommendedPermissions(forceRestart = false) }
      }
    }
    val failure = when {
      attached -> null
      !isPaired -> "pairing_unauthorized"
      else -> "helper_attach_failed"
    }
    return pairingResult(isPaired, attached, failure, method)
  }

  suspend fun reconnectHelperIfPaired(): Boolean {
    if (pairing || !supportsVirtualDisplay) return false
    return connectionLock.withLock {
      if (pairing) return@withLock false
      if (HelperHub.shell != null) return@withLock helperCapabilities() != null
      isPaired && reconnectHelperIfPairedLocked(adbConnected = false)
    }
  }

  private suspend fun reconnectHelperIfPairedLocked(adbConnected: Boolean): Boolean {
    if (!adbConnected && SystemClock.elapsedRealtime() < nextReconnectAt) return false
    if (!adbConnected) {
      if (!oemSetup.isWifiConnected()) return false
      if (oemSetup.isWirelessDebuggingEnabled() == false && !autoOn.ensureEnabled(true)) return false
    }
    var authenticated = adbConnected
    try {
      repeat(RECONNECT_ATTEMPTS) { attempt ->
        if (!isPaired || (!adbConnected && pairing)) return false
        if (HelperHub.shell != null) return helperCapabilities() != null
        val attached = withTimeoutOrNull(RECONNECT_TIMEOUT_MS) {
          val reuse = attempt == 0 && (adbConnected || runAdbIo(false, requireConnection = true) { true })
          if (!reuse && connectCandidates(null, 1_500, authenticated) != ShellConnection.CONNECTED) {
            return@withTimeoutOrNull false
          }
          authenticated = true
          helperCapabilities() != null || (HelperHub.shell == null && launchHelper())
        }
        if (attached == true) return true
      }
      return false
    } finally {
      nextReconnectAt = if (HelperHub.shell == null) SystemClock.elapsedRealtime() + RECONNECT_COOLDOWN_MS else 0L
    }
  }

  private suspend fun launchHelper(): Boolean {
    val nonce = HelperHub.issueNonce()
    var launcher: AdbStream? = null
    var attached: Boolean
    try {
      val launch = withContext(Dispatchers.IO) {
        runCatching { HelperHub.buildHelperLaunchCommand(app, nonce) }.getOrNull()
      } ?: return false
      val started = runAdbIo(false, timeoutMs = 6_000, requireConnection = true) { client ->
        val stream = client.openStream("exec:sh -c ${shellQuote(launch.detached)}")
        launcher = stream
        stream.openOutputStream().apply {
          write("$nonce\n".toByteArray(Charsets.US_ASCII))
          flush()
        }
        Log.i(TAG, "Helper launch stream opened")
        true
      }
      if (!started && launcher == null) return false
      withTimeoutOrNull(HELPER_HANDOFF_TIMEOUT_MS) {
        HelperHub.connections.first { it?.asBinder()?.isBinderAlive == true }
      }
    } finally {
      HelperHub.revokeNonce(nonce)
      attached = HelperHub.shell != null && withContext(NonCancellable) { helperCapabilities() != null }
      Log.i(TAG, if (attached) "Helper handoff received" else "Helper handoff failed or timed out")
      withContext(Dispatchers.IO + NonCancellable) { runCatching { launcher?.close() } }
    }
    return attached
  }

  private suspend fun clearPairing(): Boolean {
    destroy()
    HelperHub.resetHelper(app, shutdown = true)
    nextReconnectAt = 0L
    autoOn.reset()
    return withContext(Dispatchers.IO) {
      synchronized(adbLock) {
        runCatching {
          disconnectLocked()
          clearTlsIdentity()
          identity.reset()
          check(
            pairingPreferences.edit()
              .remove("paired")
              .remove("lastConnectHost")
              .remove("lastConnectPort")
              .commit(),
          )
          // Refresh usb-start.sh with a fresh nonce so the on-disk script never holds a revoked token.
          runCatching { HelperHub.writeUsbStartScript(app) }
        }.isSuccess
      }
    }
  }

  private enum class ShellConnection { CONNECTED, UNAUTHORIZED, KEY_UNREADABLE, FAILED, UNAVAILABLE }

  private suspend fun connectShell(endpoint: AdbEndpoint, paired: Boolean): ShellConnection {
    val timeoutSeconds = if (paired) 5L else 20L
    return runAdbIo(
      ShellConnection.FAILED,
      timeoutMs = TimeUnit.SECONDS.toMillis(timeoutSeconds) + 3_000,
      freshClient = true,
      forPairing = false,
      onKeyUnreadable = { ShellConnection.KEY_UNREADABLE },
    ) { client ->
      client.setHostAddress(endpoint.host)
      client.setTimeout(timeoutSeconds, TimeUnit.SECONDS)
      client.setThrowOnUnauthorised(paired)
      var connected = false
      try {
        connected = client.connect(endpoint.host, endpoint.port)
        if (connected) ShellConnection.CONNECTED else ShellConnection.FAILED
      } catch (_: AdbAuthenticationFailedException) {
        ShellConnection.UNAUTHORIZED
      } catch (_: AdbPairingRequiredException) {
        ShellConnection.UNAUTHORIZED
      } finally {
        if (!connected) runCatching { client.disconnect() }
      }
    }
  }

  private suspend fun <T> runAdbIo(
    fallback: T,
    timeoutMs: Long = 8_000,
    requireConnection: Boolean = false,
    freshClient: Boolean = false,
    forPairing: Boolean = false,
    onKeyUnreadable: (() -> T)? = null,
    operation: (LocalAdbClient) -> T,
  ): T = withTimeoutOrNull(timeoutMs) {
    runInterruptible(Dispatchers.IO) {
      synchronized(adbLock) {
        try {
          if (requireConnection && adb?.isConnected != true) return@synchronized fallback
          if (freshClient) disconnectLocked()
          val client = adb ?: LocalAdbClient(
            if (forPairing) identity.forPairing() else identity.forConnect(),
          ).also { adb = it }
          if (tlsClient !== client) {
            clearTlsIdentity()
            tlsClient = client
          }
          operation(client)
        } catch (_: AdbKeyUnreadableException) {
          onKeyUnreadable?.invoke() ?: fallback
        } catch (interrupted: InterruptedException) {
          throw interrupted
        } catch (error: Exception) {
          Log.w(TAG, "ADB IO error: ${error.javaClass.simpleName}: ${error.message}")
          fallback
        } catch (error: LinkageError) {
          Log.w(TAG, "ADB IO linkage error: ${error.javaClass.simpleName}: ${error.message}")
          fallback
        }
      }
    }
  } ?: fallback

  private fun currentLocalAddresses(): Set<InetAddress> = runCatching {
    NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
      .flatMap { it.inetAddresses.toList() }
      .toSet()
  }.getOrDefault(emptySet())

  private suspend fun discoverLocalEndpoints(type: String, timeoutMs: Long): List<AdbEndpoint> {
    return discoveryLock.withLock {
      val nsd = app.getSystemService(NsdManager::class.java)
      val resolved = linkedMapOf<ServiceKey, List<AdbEndpoint>>()
      val services = mutableMapOf<ServiceKey, NsdServiceInfo>()
      val watches = mutableMapOf<ServiceKey, () -> Unit>()
      val queue = ArrayDeque<NsdServiceInfo>()
      var discovery: NsdManager.DiscoveryListener? = null
      var settle: Runnable? = null
      val multicastLock: WifiManager.MulticastLock? = runCatching {
        app.getSystemService(WifiManager::class.java)?.createMulticastLock("Cherry:PhoneControlDiscovery")
      }.getOrNull()
      try {
        runCatching { multicastLock?.acquire() }
        withTimeoutOrNull(timeoutMs) {
          suspendCancellableCoroutine<Unit> { continuation ->
            var resolving = false
            fun finish() {
              if (continuation.isActive) continuation.resume(Unit)
            }
            fun update(candidate: NsdServiceInfo, port: Int, hosts: List<InetAddress>) {
              val key = serviceKey(candidate)
              if (!continuation.isActive || services[key] !== candidate) return
              resolved.remove(key)
              if (port !in 1..65535) return
              val localAddrs = currentLocalAddresses()
              val matchedHosts = hosts.filter { it.isLoopbackAddress || it in localAddrs }
                .mapNotNull { (it as? Inet4Address)?.hostAddress ?: it.hostAddress }
                .distinct()
              if (matchedHosts.isNotEmpty()) {
                // Prefer actual resolved Wi-Fi IPv4 host AND loopback as backup.
                resolved[key] = (matchedHosts + LOOPBACK).distinct().map { AdbEndpoint(it, port) }
                if (settle == null) {
                  settle = Runnable {
                    settle = null
                    if (resolved.isNotEmpty()) finish()
                  }.also { handler.postDelayed(it, DISCOVERY_SETTLE_MS) }
                }
              }
            }
            fun resolveNext() {
              if (resolving || !continuation.isActive) return
              val candidate = queue.removeFirstOrNull() ?: return
              resolving = true
              try {
                nsd.resolveService(candidate, object : NsdManager.ResolveListener {
                  override fun onResolveFailed(service: NsdServiceInfo, errorCode: Int) {
                    handler.post {
                      resolving = false
                      resolveNext()
                    }
                  }
                  override fun onServiceResolved(service: NsdServiceInfo) {
                    handler.post {
                      resolving = false
                      update(candidate, service.port, listOfNotNull(service.host))
                      resolveNext()
                    }
                  }
                })
              } catch (_: RuntimeException) {
                resolving = false
                resolveNext()
              }
            }

            val listener = object : NsdManager.DiscoveryListener {
              override fun onDiscoveryStarted(serviceType: String) = Unit
              override fun onDiscoveryStopped(serviceType: String) = Unit
              override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
              override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                handler.post { finish() }
              }
              override fun onServiceLost(service: NsdServiceInfo) {
                handler.post {
                  if (!continuation.isActive) return@post
                  val key = serviceKey(service)
                  resolved.remove(key)
                  services.remove(key)?.let { lost -> queue.remove(lost) }
                  watches.remove(key)?.invoke()
                }
              }
              override fun onServiceFound(service: NsdServiceInfo) {
                handler.post {
                  if (!continuation.isActive) return@post
                  val key = serviceKey(service)
                  if (key in services || services.size >= MAX_DISCOVERY_QUEUE) return@post
                  services[key] = service
                  if (Build.VERSION.SDK_INT >= 34) {
                    val stop = watchService(
                      nsd, service,
                      update = { info -> update(service, info.port, info.hostAddresses) },
                      lost = { if (services[key] === service) resolved.remove(key) },
                      failed = {
                        if (services[key] === service) {
                          services.remove(key)
                          watches.remove(key)
                        }
                      },
                    )
                    if (stop != null) watches[key] = stop else services.remove(key)
                  } else {
                    queue.addLast(service)
                    resolveNext()
                  }
                }
              }
            }
            discovery = listener
            try {
              nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
            } catch (_: RuntimeException) {
              finish()
            }
          }
        }
        withContext(Dispatchers.Main.immediate) {
          resolved.values.reversed().flatten().distinct()
        }
      } finally {
        withContext(Dispatchers.Main.immediate + NonCancellable) {
          settle?.let { handler.removeCallbacks(it) }
          discovery?.let { runCatching { nsd.stopServiceDiscovery(it) } }
          watches.values.toList().forEach { it() }
          watches.clear()
          services.clear()
          queue.clear()
        }
        if (multicastLock?.isHeld == true) runCatching { multicastLock.release() }
      }
    }
  }

  private data class ServiceKey(val name: String, val network: android.net.Network?)

  private fun serviceKey(info: NsdServiceInfo) =
    ServiceKey(info.serviceName, if (Build.VERSION.SDK_INT >= 33) info.network else null)

  @android.annotation.TargetApi(34)
  private fun watchService(
    nsd: NsdManager,
    service: NsdServiceInfo,
    update: (NsdServiceInfo) -> Unit,
    lost: () -> Unit,
    failed: () -> Unit,
  ): (() -> Unit)? {
    val callback = object : NsdManager.ServiceInfoCallback {
      override fun onServiceUpdated(info: NsdServiceInfo) = update(info)
      override fun onServiceInfoCallbackRegistrationFailed(code: Int) = failed()
      override fun onServiceLost() = lost()
      override fun onServiceInfoCallbackUnregistered() = Unit
    }
    return try {
      nsd.registerServiceInfoCallback(service, app.mainExecutor, callback)
      fun stop() { runCatching { nsd.unregisterServiceInfoCallback(callback) } }
      ::stop
    } catch (_: RuntimeException) {
      null
    }
  }

  private fun disconnectLocked() {
    adb?.let { runCatching { it.disconnect() } }
    adb = null
  }

  private fun pairingResult(
    paired: Boolean,
    connected: Boolean,
    message: String? = null,
    method: String? = null,
  ): Map<String, Any> = buildMap {
    put("ok", connected)
    put("paired", paired)
    put("connected", connected)
    message?.let { put("message", it) }
    method?.let { put("method", it) }
  }

  private class LocalAdbClient(private val identity: KeyStore.PrivateKeyEntry) : AbsAdbConnectionManager() {
    init {
      setApi(Build.VERSION.SDK_INT)
      setHostAddress(LOOPBACK)
    }

    override fun getPrivateKey(): PrivateKey = identity.privateKey
    override fun getCertificate(): Certificate = identity.certificate
    override fun getDeviceName(): String = "CherryPhoneControl"
  }

  companion object {
    private val adbLock = Any()
    private var tlsClient: LocalAdbClient? = null

    private fun clearTlsIdentity() {
      val field = Class.forName("io.github.muntashirakon.adb.SslUtils").getDeclaredField("sslContext")
      field.isAccessible = true
      field.set(null, null)
      tlsClient = null
    }

    private const val TAG = "CherryPhonePairing"
    private const val LOOPBACK = "127.0.0.1"
    private const val PAIRING_SERVICE = "_adb-tls-pairing._tcp"
    private const val CONNECT_SERVICE = "_adb-tls-connect._tcp"
    private const val SHELL_STDOUT = 1
    private const val SHELL_EXIT = 3
    private const val MAX_SHELL_OUTPUT = 64 * 1024
    private const val MAX_DISCOVERY_QUEUE = 24
    private const val DISCOVERY_SETTLE_MS = 700L
    private const val TLS_RETRY_DELAY_MS = 300L
    private const val HELPER_HANDOFF_TIMEOUT_MS = 15_000L
    private const val RECONNECT_ATTEMPTS = 2
    private const val RECONNECT_TIMEOUT_MS = 20_000L
    private const val RECONNECT_COOLDOWN_MS = 15_000L
  }
}
