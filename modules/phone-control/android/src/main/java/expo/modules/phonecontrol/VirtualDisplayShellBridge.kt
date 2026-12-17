package expo.modules.phonecontrol

import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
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
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException
import kotlin.coroutines.resume

@Suppress("DEPRECATION") // NSD resolveService and real display dimensions work on all supported APIs.
internal class VirtualDisplayShellBridge(
  private val context: Context,
  private val scope: CoroutineScope,
  private val emitPairingStatus: (Map<String, Any>) -> Unit,
) {
  private val displayManager = context.getSystemService(DisplayManager::class.java)
  private val handler = Handler(Looper.getMainLooper())
  private val pairingPreferences = context.getSharedPreferences("phone_control_pairing", Context.MODE_PRIVATE)
  private val identity = LocalAdbKeyStore(context)
  private val displayLifecycle = Mutex()
  private var activeDisplay: AgentDisplay? = null
  private var generation = 0L
  private var freshAfterMs: Long? = null
  private var framePackage: String? = null
  private var framesRedacted = false
  private var keepAwake: Job? = null
  private val discoveryLock = Mutex()
  private val connectionLock = Mutex()
  private var nextReconnectAt = 0L
  private var wirelessNonce: String? = null
  private var pairing = false
  private val isPaired: Boolean get() = identity.hasIdentity && pairingPreferences.getBoolean("paired", false)
  private var guidedPairing: PhoneControlPairingNotifier? = null
  private var settingsOpened = false
  @Volatile private var closed = false
  private var adb: LocalAdbClient? = null // Guarded by adbLock.

  init {
    scope.launch {
      HelperHub.connections.collect { shell ->
        val active = activeDisplay ?: return@collect
        if (!sameHelper(active.owner, shell)) destroy(active)
      }
    }
  }

  val displayId: Int?
    get() = activeDisplay?.takeIf { sameHelper(it.owner, HelperHub.shell) }?.id?.takeIf {
      displayManager.getDisplay(it)?.isValid == true
    }

  val supportsVirtualDisplay: Boolean
    get() = Build.VERSION.SDK_INT >= 31 &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_ACTIVITIES_ON_SECONDARY_DISPLAYS)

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

  fun size(displayId: Int): Point? =
    displayManager.getDisplay(displayId)?.let { display -> Point().also(display::getRealSize) }

  suspend fun create(options: Map<String, Any?>): Map<String, Any?> {
    if (!supportsVirtualDisplay || closed || pairing) return status()
    return createDisplay(options)
  }

  private suspend fun createDisplay(options: Map<String, Any?>): Map<String, Any?> = displayLifecycle.withLock {
    val shell = HelperHub.shell ?: return@withLock status()
    if (displayId != null || closed || pairing) return@withLock status()
    destroyLocked()
    val defaultSize = size(Display.DEFAULT_DISPLAY) ?: return@withLock status()
    val width = (options["width"] as? Number)?.toInt() ?: defaultSize.x
    val height = (options["height"] as? Number)?.toInt() ?: defaultSize.y
    val density = (options["densityDpi"] as? Number)?.toInt() ?: context.resources.displayMetrics.densityDpi
    if (width !in 1..4096 || height !in 1..4096 || density !in 72..1000) return@withLock status()

    val target = runCatching { AgentDisplay(shell, width, height, ++generation) }.getOrNull()
      ?: return@withLock status()
    var retained = false
    try {
      val created = callHelper(shell, false) { target.create(density, trusted = true) }
      if (created && !closed && sameHelper(shell, HelperHub.shell)) {
        activeDisplay = target
        retained = true
        if (options["keepScreenAwake"] != false) {
          keepAwake = scope.launch {
            while (activeDisplay === target && sameHelper(shell, HelperHub.shell)) {
              callHelper(shell, false) { it.pokeDisplay(target.id) }
              delay(4_000)
            }
          }
        }
      }
    } finally {
      if (!retained) release(target)
    }
    status()
  }

  suspend fun destroy() = displayLifecycle.withLock { destroyLocked() }

  private suspend fun destroy(expected: AgentDisplay) = displayLifecycle.withLock {
    if (activeDisplay === expected) destroyLocked()
  }

  private suspend fun destroyLocked() {
    keepAwake?.cancel()
    keepAwake = null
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

  fun invalidateFrames(id: Int) {
    val target = activeDisplay?.takeIf { it.id == id } ?: return
    framesRedacted = true
    target.invalidate()
  }

  fun observeFramePackage(id: Int, owner: String) {
    if (activeDisplay?.id != id) return
    if (framesRedacted || (framePackage != null && framePackage != owner)) {
      // Frames may have arrived while the previous owner or password field was still visible.
      requestFreshFrame(id)
    }
    framePackage = owner
    framesRedacted = false
  }

  fun requestFreshFrame(id: Int) {
    val target = activeDisplay?.takeIf { it.id == id && id == displayId } ?: return
    target.invalidate()
    target.discardPendingImages()
    // The IPC has returned. Drop queued buffers and exclude even the current millisecond.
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
    target.invalidate()
    return onDisplay(requestedDisplay) {
      it.launchApp(requestedDisplay, component.packageName, component.flattenToShortString())
    }
  }

  suspend fun bringToFront(packageName: String): Boolean =
    callHelper(HelperHub.shell, false) { it.bringToFront(packageName) }

  suspend fun sendTap(id: Int, x: Int, y: Int): Boolean = onDisplay(id) { it.injectTap(id, x, y) }

  suspend fun sendSwipe(id: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean =
    onDisplay(id) { it.injectSwipe(id, x1, y1, x2, y2, durationMs) }

  suspend fun sendBack(id: Int): Boolean = onDisplay(id) { it.injectKey(id, KeyEvent.KEYCODE_BACK) }

  suspend fun sendHome(id: Int): Boolean = onDisplay(id) { it.injectKey(id, KeyEvent.KEYCODE_HOME) }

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
    id: Int, text: String, expectedPackage: String, safeToType: () -> Boolean,
  ): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    if (text.length > 16_384 || topPackage(id) != expectedPackage || !safeToType()) return false
    var pasted: Boolean
    var restored: Boolean
    try {
      if (callHelper(target.owner, -1) { it.setClipText(text) } != 0) return false
      delay(80)
      if (topPackage(id) != expectedPackage || !safeToType()) return false
      pasted = onDisplay(id) { it.injectCtrlKey(id, KeyEvent.KEYCODE_V) }
      if (pasted) delay(150)
    } finally {
      restored = withContext(NonCancellable) { callHelper(target.owner, false) { it.restoreClip() } }
    }
    return pasted && restored
  }

  private suspend fun onDisplay(id: Int, call: (IPhoneControlShell) -> Boolean): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    try {
      return callHelper(target.owner, false, call)
    } finally {
      // A lost reply can still mean input was injected. Never reuse an in-flight frame.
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
    if (Build.VERSION.SDK_INT < 31 || closed) return null
    val nonce = HelperHub.issueNonce()
    return runCatching { HelperHub.buildHelperLaunchCommand(context, nonce).usb }.getOrElse {
      HelperHub.revokeNonce(nonce)
      null
    }
  }

  suspend fun grantRecommendedPermissions(): Bundle {
    val packageName = context.packageName
    val result = callHelper<Bundle?>(HelperHub.shell, null) {
      it.grantRecommendedPermissions(packageName, phoneControlAccessibilityComponent(packageName))
    }
    if (result != null) return result
    if (pairing || closed) return permissionGrantResult(false, false, "shell_grant_unavailable")
    val script = permissionGrantCommand(packageName, Process.myUid() / 100_000)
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
    return readPermissionGrant(context, packageName, output)
  }

  suspend fun startGuidedPairing(): Boolean {
    if (closed || Build.VERSION.SDK_INT < 30) return false
    stopGuidedPairing(emitIdle = false)
    if (closed || pairing) return false
    settingsOpened = false
    guidedPairing = PhoneControlPairingNotifier(context, this, scope, emitPairingStatus).also { it.start() }
    return true
  }

  suspend fun prepareWirelessSettings() {
    // The JS runtime can reuse a searching/code_ready subscription on a second tap.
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

  suspend fun discoverPairingPorts(): List<Int> = discoverLocalPorts(PAIRING_SERVICE, 180_000)

  suspend fun discoverPairingPort(): Int? = discoverPairingPorts().firstOrNull()

  suspend fun waitForPairingDialog(): Boolean = discoverPairingPort() != null

  private enum class PairOutcome { PAIRED, UNREACHABLE, REJECTED }

  private suspend fun pairPort(port: Int, code: String): PairOutcome =
    runAdbIo(PairOutcome.UNREACHABLE, timeoutMs = 10_000, freshClient = true) { client ->
      try {
        if (client.pair(LOOPBACK, port, code)) PairOutcome.PAIRED else PairOutcome.REJECTED
      } catch (error: Exception) {
        val cause = error.cause
        when {
          error is ConnectException || error is NoRouteToHostException || error is SocketTimeoutException ||
            cause is ConnectException || cause is NoRouteToHostException || cause is SocketTimeoutException -> {
            Log.w(TAG, "Pairing port $port unreachable: ${error.javaClass.simpleName}")
            PairOutcome.UNREACHABLE
          }
          error is SSLException || error is EOFException || error is IOException -> {
            Log.w(TAG, "Pairing port $port rejected/failed: ${error.javaClass.simpleName}: ${error.message}")
            PairOutcome.REJECTED
          }
          else -> {
            Log.w(TAG, "Pairing port $port rejected: ${error.javaClass.simpleName}: ${error.message}")
            PairOutcome.REJECTED
          }
        }
      }
    }

  suspend fun pairAndConnect(
    code: String?,
    requestedPairingPort: Int?,
    requestedConnectPort: Int?,
    resetPairing: Boolean,
    observedPairingPorts: List<Int> = emptyList(),
    method: String = "manual_code",
    onConnecting: () -> Unit = {},
  ): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 30 || closed) return pairingResult(false, false, "wireless_debugging_unsupported")
    if (pairing) return pairingResult(false, false, "pairing_in_progress")
    if (code != null && !PAIRING_CODE.matches(code)) return pairingResult(false, false, "invalid_pairing_code")
    if (requestedPairingPort != null && requestedPairingPort !in 1..65535) {
      return pairingResult(false, false, "invalid_pairing_port")
    }
    if (requestedConnectPort != null && requestedConnectPort !in 1..65535) {
      return pairingResult(false, false, "invalid_connect_port")
    }

    pairing = true
    try {
      return connectionLock.withLock {
        if (closed) return@withLock pairingResult(false, false, "wireless_debugging_unsupported")
        if (resetPairing && !clearPairing()) return@withLock pairingResult(false, false, "pairing_reset_failed")
        if (!resetPairing && code == null && requestedConnectPort == null) {
          if (helperCapabilities() != null) {
            return@withLock pairingResult(isPaired, true, method = "existing_shell")
          }
          if (isPaired && runAdbIo(false, requireConnection = true) { true }) {
            return@withLock afterAdbConnect("existing_shell")
          }
        }
        if (!isPaired && code == null && requestedConnectPort == null) {
          return@withLock pairingResult(false, false, "manual_pairing_required")
        }
        val effectiveMethod = if (code == null) "existing_shell" else method
        if (code != null) {
          val initialPorts = (listOfNotNull(requestedPairingPort) + observedPairingPorts).distinct()
          val tried = mutableSetOf<Int>()
          var paired = false
          var rejected = false
          suspend fun tryPorts(ports: List<Int>): Boolean {
            for (port in ports) {
              if (closed || !tried.add(port)) continue
              when (pairPort(port, code)) {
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
          tryPorts(initialPorts)
          if (!paired && !rejected && requestedPairingPort == null) {
            val discovered = discoverLocalPorts(PAIRING_SERVICE, 4_500, requestedPairingPort)
            tryPorts(discovered)
          }
          if (!paired) {
            val reason = if (rejected) "pairing_failed" else "pairing_service_unavailable"
            return@withLock pairingResult(false, false, reason, effectiveMethod)
          }
          pairingPreferences.edit().putBoolean("paired", true).apply()
          Log.i(TAG, "Wireless ADB pairing succeeded ($effectiveMethod)")
        }
        onConnecting()
        when (connectCandidates(requestedConnectPort, 3_500)) {
          ShellConnection.CONNECTED -> afterAdbConnect(effectiveMethod)
          ShellConnection.UNAUTHORIZED -> pairingResult(false, false, "pairing_unauthorized", effectiveMethod)
          ShellConnection.UNAVAILABLE -> pairingResult(isPaired, false, "connect_service_unavailable", effectiveMethod)
          ShellConnection.FAILED -> pairingResult(isPaired, false, "shell_connection_failed", effectiveMethod)
        }
      }
    } finally {
      pairing = false
    }
  }

  private suspend fun connectCandidates(
    requestedConnectPort: Int?, discoveryMs: Long, alreadyAuthenticated: Boolean = false,
  ): ShellConnection {
    val paired = isPaired
    val attempted = mutableSetOf<Int>()
    var unauthorized = false
    suspend fun attempt(ports: List<Int>): Boolean {
      for (port in ports) {
        if (closed || !attempted.add(port)) continue
        var result = connectShell(port, paired)
        if ((result == ShellConnection.UNAUTHORIZED || result == ShellConnection.FAILED) && !closed) {
          delay(TLS_RETRY_DELAY_MS)
          result = connectShell(port, paired)
        }
        when (result) {
          ShellConnection.CONNECTED -> {
            pairingPreferences.edit().putBoolean("paired", true).putInt("lastConnectPort", port).apply()
            Log.i(TAG, "Connected to wireless ADB on port $port")
            return true
          }
          ShellConnection.UNAUTHORIZED -> unauthorized = true
          else -> Unit
        }
      }
      return false
    }

    if (requestedConnectPort != null &&
      attempt(discoverLocalPorts(CONNECT_SERVICE, discoveryMs, requestedConnectPort))
    ) {
      return ShellConnection.CONNECTED
    }
    if (paired) {
      val lastPort = pairingPreferences.getInt("lastConnectPort", 0)
      if (lastPort in 1..65535 && attempt(listOf(lastPort))) return ShellConnection.CONNECTED
    }
    val publishedPort = LocalAdbPortProbe.findConnectPort(attempted)
    if (publishedPort != null && attempt(listOf(publishedPort))) return ShellConnection.CONNECTED
    if (attempt(discoverLocalPorts(CONNECT_SERVICE, discoveryMs))) {
      return ShellConnection.CONNECTED
    }
    if (paired) {
      val scannedPorts = LocalAdbPortProbe.scanLocalConnectPorts(context, attempted)
      if (scannedPorts.isNotEmpty() && attempt(scannedPorts)) return ShellConnection.CONNECTED
    }
    // A failed relaunch cannot undo authentication already proved during this attempt.
    if (closed || alreadyAuthenticated) return ShellConnection.FAILED
    if (unauthorized) {
      pairingPreferences.edit().putBoolean("paired", false).apply()
      return ShellConnection.UNAUTHORIZED
    }
    return if (attempted.isEmpty()) ShellConnection.UNAVAILABLE else ShellConnection.FAILED
  }

  private suspend fun afterAdbConnect(method: String): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 31) return pairingResult(true, true, method = method)
    val attached = helperCapabilities() != null || reconnectHelperIfPairedLocked(adbConnected = true)
    val failure = when {
      attached -> null
      !isPaired -> "pairing_unauthorized"
      else -> "helper_attach_failed"
    }
    return pairingResult(isPaired, attached, failure, method)
  }

  suspend fun reconnectHelperIfPaired(): Boolean {
    if (closed || pairing || !supportsVirtualDisplay) return false
    return connectionLock.withLock {
      if (closed || pairing) return@withLock false
      if (HelperHub.shell != null) return@withLock helperCapabilities() != null
      isPaired && reconnectHelperIfPairedLocked(adbConnected = false)
    }
  }

  // Only connection setup can be retried. A lost Binder reply never authorizes another input action.
  private suspend fun reconnectHelperIfPairedLocked(adbConnected: Boolean): Boolean {
    if (!adbConnected && SystemClock.elapsedRealtime() < nextReconnectAt) return false
    var authenticated = adbConnected
    try {
      repeat(RECONNECT_ATTEMPTS) { attempt ->
        if (closed || !isPaired || (!adbConnected && pairing)) return false
        if (HelperHub.shell != null) return helperCapabilities() != null
        val attached = withTimeoutOrNull(RECONNECT_TIMEOUT_MS) {
          val reuse = attempt == 0 && (adbConnected || runAdbIo(false, requireConnection = true) { true })
          if (!reuse && connectCandidates(null, 1_500, authenticated) != ShellConnection.CONNECTED) {
            return@withTimeoutOrNull false
          }
          authenticated = true
          !closed && (helperCapabilities() != null || (HelperHub.shell == null && launchHelper()))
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
    wirelessNonce = nonce
    var launcher: AdbStream? = null
    var attached: Boolean
    try {
      val launch = runCatching { HelperHub.buildHelperLaunchCommand(context, nonce) }.getOrNull() ?: return false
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
      // The detached script can exit between write and flush. Only the Binder confirms attachment.
      if (closed || (!started && launcher == null)) return false
      withTimeoutOrNull(HELPER_HANDOFF_TIMEOUT_MS) {
        HelperHub.connections.first { it?.asBinder()?.isBinderAlive == true }
      }
    } finally {
      HelperHub.revokeNonce(nonce)
      // Cancellation may race the handoff after the provider consumed the nonce.
      attached = !closed && HelperHub.shell != null && withContext(NonCancellable) { helperCapabilities() != null }
      Log.i(TAG, if (attached) "Helper handoff received" else "Helper handoff failed or timed out")
      if (!attached) HelperHub.resetHelper(nonce)
      if (!attached && wirelessNonce == nonce) wirelessNonce = null
      withContext(Dispatchers.IO + NonCancellable) { runCatching { launcher?.close() } }
    }
    return attached
  }

  private fun detachWirelessHelper() {
    wirelessNonce?.let(HelperHub::resetHelper)
    wirelessNonce = null
  }

  private suspend fun clearPairing(): Boolean {
    destroy()
    HelperHub.resetHelper()
    wirelessNonce = null
    nextReconnectAt = 0L
    return withContext(Dispatchers.IO) {
      synchronized(adbLock) {
        runCatching {
          disconnectLocked()
          clearTlsIdentity()
          identity.reset()
          check(pairingPreferences.edit().remove("paired").remove("lastConnectPort").commit())
        }.isSuccess
      }
    }
  }

  private enum class ShellConnection { CONNECTED, UNAUTHORIZED, FAILED, UNAVAILABLE }

  private suspend fun connectShell(port: Int, paired: Boolean): ShellConnection {
    val timeoutSeconds = if (paired) 5L else 20L
    return runAdbIo(
      ShellConnection.FAILED, timeoutMs = TimeUnit.SECONDS.toMillis(timeoutSeconds) + 3_000, freshClient = true,
    ) { client ->
      client.setTimeout(timeoutSeconds, TimeUnit.SECONDS)
      client.setThrowOnUnauthorised(paired)
      var connected = false
      try {
        connected = client.connect(LOOPBACK, port) && !closed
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
    operation: (LocalAdbClient) -> T,
  ): T = withTimeoutOrNull(timeoutMs) {
    runInterruptible(Dispatchers.IO) {
      synchronized(adbLock) {
        try {
          if (closed || (requireConnection && adb?.isConnected != true)) return@synchronized fallback
          if (freshClient) disconnectLocked()
          val client = adb ?: LocalAdbClient(identity.loadOrCreate()).also { adb = it }
          if (tlsClient !== client) {
            clearTlsIdentity()
            tlsClient = client
          }
          operation(client)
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

  private suspend fun discoverLocalPorts(type: String, timeoutMs: Long, requestedPort: Int? = null): List<Int> {
    if (requestedPort != null) return listOf(requestedPort)
    return discoveryLock.withLock {
      val nsd = context.getSystemService(NsdManager::class.java)
      val resolved = linkedMapOf<ServiceKey, Int>()
      val services = mutableMapOf<ServiceKey, NsdServiceInfo>()
      val watches = mutableMapOf<ServiceKey, () -> Unit>()
      val queue = ArrayDeque<NsdServiceInfo>()
      var discovery: NsdManager.DiscoveryListener? = null
      var settle: Runnable? = null
      val multicastLock: WifiManager.MulticastLock? = runCatching {
        context.applicationContext.getSystemService(WifiManager::class.java)
          ?.createMulticastLock("Cherry:PhoneControlDiscovery")
      }.getOrNull()
      try {
        // Discovery may still work without a lock on devices that deny multicast control.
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
              val addresses = if (hosts.any { it.isLoopbackAddress }) emptySet() else currentLocalAddresses()
              if (port in 1..65535 && hosts.any { it.isLoopbackAddress || it in addresses }) {
                resolved[key] = port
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
                    val stop = watchService(nsd, service,
                      update = { info -> update(service, info.port, info.hostAddresses) },
                      lost = { if (services[key] === service) resolved.remove(key) },
                      failed = {
                        if (services[key] === service) {
                          services.remove(key)
                          watches.remove(key)
                        }
                      })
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
        // A match near the overall deadline still counts even if the settling window was cut short.
        resolved.values.reversed().distinct()
      } finally {
        settle?.let { handler.removeCallbacks(it) }
        discovery?.let { runCatching { nsd.stopServiceDiscovery(it) } }
        watches.values.toList().forEach { it() }
        services.clear()
        if (multicastLock?.isHeld == true) runCatching { multicastLock.release() }
      }
    }
  }

  private data class ServiceKey(val name: String, val network: android.net.Network?)

  private fun serviceKey(info: NsdServiceInfo) =
    ServiceKey(info.serviceName, if (Build.VERSION.SDK_INT >= 33) info.network else null)

  @android.annotation.TargetApi(34)
  private fun watchService(
    nsd: NsdManager, service: NsdServiceInfo, update: (NsdServiceInfo) -> Unit,
    lost: () -> Unit, failed: () -> Unit,
  ): (() -> Unit)? {
    val callback = object : NsdManager.ServiceInfoCallback {
      override fun onServiceUpdated(info: NsdServiceInfo) = update(info)
      override fun onServiceInfoCallbackRegistrationFailed(code: Int) = failed()
      override fun onServiceLost() = lost()
      override fun onServiceInfoCallbackUnregistered() = Unit
    }
    return try {
      nsd.registerServiceInfoCallback(service, context.mainExecutor, callback)
      fun stop() { runCatching { nsd.unregisterServiceInfoCallback(callback) } }
      ::stop
    } catch (_: RuntimeException) {
      null
    }
  }

  suspend fun close() {
    closed = true
    stopGuidedPairing(emitIdle = false)
    destroy()
    detachWirelessHelper()
    withContext(Dispatchers.IO) {
      synchronized(adbLock) {
        val ownsTlsContext = adb != null && tlsClient === adb
        disconnectLocked()
        if (ownsTlsContext) runCatching { clearTlsIdentity() }
      }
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
    override fun getDeviceName(): String = "Cherry Phone Control"
  }

  companion object {
    private val adbLock = Any()
    private var tlsClient: LocalAdbClient? = null

    private fun clearTlsIdentity() {
      // This is a field in the pinned library, so hidden Android API enforcement does not apply.
      // Fail pairing closed if the field is unavailable rather than presenting a stale certificate.
      val field = Class.forName("io.github.muntashirakon.adb.SslUtils").getDeclaredField("sslContext")
      field.isAccessible = true
      field.set(null, null)
      tlsClient = null
    }

    private const val TAG = "CherryPhonePairing"
    private const val LOOPBACK = "127.0.0.1"
    private const val PAIRING_SERVICE = "_adb-tls-pairing._tcp"
    private const val CONNECT_SERVICE = "_adb-tls-connect._tcp"
    private val PAIRING_CODE = Regex("[0-9]{6}")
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
