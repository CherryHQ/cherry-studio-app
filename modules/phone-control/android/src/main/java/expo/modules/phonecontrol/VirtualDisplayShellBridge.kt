package expo.modules.phonecontrol

import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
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
import java.net.InetAddress
import java.net.NetworkInterface
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

@Suppress("DEPRECATION") // NSD resolveService and real display dimensions work on all supported APIs.
internal class VirtualDisplayShellBridge(private val context: Context, private val scope: CoroutineScope) {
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
  private var pairing = false
  private var guidedPairing: PhoneControlPairingNotifier? = null
  @Volatile private var closed = false
  private var adb: LocalAdbClient? = null // Guarded by adbLock.
  private var helperStream: Pair<String, AdbStream>? = null // Guarded by adbLock.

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
    shell.capabilities?.takeIf { it.getInt("uid") == Process.SHELL_UID }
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

  suspend fun create(options: Map<String, Any?>): Map<String, Any?> = displayLifecycle.withLock {
    val shell = HelperHub.shell ?: return@withLock status()
    if (!supportsVirtualDisplay || displayId != null || closed || pairing) return@withLock status()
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
    val target = activeDisplay?.takeIf { it.id == id } ?: return
    if (framesRedacted || (framePackage != null && framePackage != owner)) {
      // Frames may have arrived while the previous owner or password field was still visible.
      target.invalidate()
      requestFreshFrame(id, SystemClock.elapsedRealtime())
    }
    framePackage = owner
    framesRedacted = false
  }

  fun requestFreshFrame(id: Int, afterMs: Long) {
    if (id == displayId) freshAfterMs = afterMs
  }

  suspend fun capture(id: Int, windowSinceMs: Long): String? {
    val target = activeDisplay?.takeIf { it.id == id && id == displayId } ?: return null
    val threshold = freshAfterMs
    freshAfterMs = null
    val frame = target.capture(threshold, windowSinceMs)
    return frame.takeIf { target === activeDisplay && id == displayId }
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
    requestFreshFrame(requestedDisplay, SystemClock.elapsedRealtime())
    return callHelper(target.owner, false) {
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

  suspend fun inputTextViaClipboard(id: Int, text: String, expectedPackage: String): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    if (text.length > 16_384 || topPackage(id) != expectedPackage) return false
    var pasted: Boolean
    var restored: Boolean
    try {
      if (callHelper(target.owner, -1) { it.setClipText(text) } != 0) return false
      delay(80)
      pasted = topPackage(id) == expectedPackage && onDisplay(id) { it.injectCtrlKey(id, KeyEvent.KEYCODE_V) }
      if (pasted) delay(150)
    } finally {
      restored = withContext(NonCancellable) { callHelper(target.owner, false) { it.restoreClip() } }
    }
    return pasted && restored
  }

  private suspend fun onDisplay(id: Int, call: (IPhoneControlShell) -> Boolean): Boolean {
    val target = activeDisplay?.takeIf { it.id == id && displayId == id } ?: return false
    return callHelper(target.owner, false, call)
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

  fun startGuidedPairing(emit: (Map<String, Any>) -> Unit): Boolean {
    if (closed || pairing || Build.VERSION.SDK_INT < 30) return false
    guidedPairing = PhoneControlPairingNotifier(context, this, scope, emit).also { it.start() }
    return true
  }

  suspend fun stopGuidedPairing(emitIdle: Boolean = true) {
    val jobs = guidedPairing?.stop(emitIdle)
    guidedPairing = null
    jobs?.joinAll()
  }

  suspend fun discoverPairingPort(): Int? = discoverLocalPort(PAIRING_SERVICE, 90_000)

  suspend fun waitForPairingDialog(): Boolean = discoverPairingPort() != null

  suspend fun pairAndConnect(
    code: String?,
    requestedPairingPort: Int?,
    requestedConnectPort: Int?,
    resetPairing: Boolean,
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
      if (resetPairing && !clearPairing()) return pairingResult(false, false, "pairing_reset_failed")
      if (!resetPairing && code == null && requestedConnectPort == null) {
        if (helperCapabilities() != null) {
          return pairingResult(pairingPreferences.getBoolean("paired", false), true, method = "existing_shell")
        }
        if (runAdbIo(false, requireConnection = true) { true }) {
          return afterAdbConnect("existing_shell")
        }
      }
      var paired = identity.hasIdentity && pairingPreferences.getBoolean("paired", false)
      if (!paired && code == null && requestedConnectPort == null) {
        return pairingResult(false, false, "manual_pairing_required")
      }
      if (code != null) {
        val port = requestedPairingPort ?: discoverLocalPort(PAIRING_SERVICE, 3_500)
          ?: return pairingResult(false, false, "pairing_service_unavailable")
        paired = runAdbIo(false, freshClient = true) { it.pair(LOOPBACK, port, code) }
        if (!paired) return pairingResult(false, false, "pairing_failed", "manual_code")
        pairingPreferences.edit().putBoolean("paired", true).apply()
      }
      val method = if (code == null) "existing_shell" else "manual_code"
      onConnecting()
      val attempted = mutableSetOf<Int>()
      suspend fun attempt(port: Int?): Map<String, Any>? {
        if (port == null || !attempted.add(port)) return null
        return when (connectShell(port, paired)) {
          ShellConnection.CONNECTED -> {
            pairingPreferences.edit().putBoolean("paired", true).putInt("lastConnectPort", port).apply()
            afterAdbConnect(method)
          }
          ShellConnection.UNAUTHORIZED -> {
            pairingPreferences.edit().putBoolean("paired", false).apply()
            pairingResult(false, false, "pairing_unauthorized", method)
          }
          ShellConnection.FAILED -> null
        }
      }
      attempt(requestedConnectPort ?: discoverLocalPort(CONNECT_SERVICE, 6_000))?.let { return it }
      if (requestedConnectPort == null && paired) {
        attempt(pairingPreferences.getInt("lastConnectPort", 0).takeIf { it in 1..65535 })?.let { return it }
        attempt(LocalAdbPortProbe.findConnectPort(attempted))?.let { return it }
      }
      val failure = if (attempted.isEmpty()) "connect_service_unavailable" else "shell_connection_failed"
      return pairingResult(paired, false, failure, method)
    } finally {
      pairing = false
    }
  }

  private suspend fun afterAdbConnect(method: String): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 31) return pairingResult(true, true, method = method)
    val attached = helperCapabilities() != null || launchHelper()
    return pairingResult(true, attached, if (attached) null else "helper_attach_failed", method)
  }

  private suspend fun launchHelper(): Boolean {
    val nonce = HelperHub.issueNonce()
    var attached = false
    try {
      val launch = runCatching { HelperHub.buildHelperLaunchCommand(context, nonce) }.getOrNull() ?: return false
      val started = runAdbIo(false, timeoutMs = 6_000, requireConnection = true) { client ->
        closeHelperStream()
        val stream = client.openStream("exec:${launch.exec}")
        try {
          stream.openOutputStream().use { it.write("$nonce\n".toByteArray(Charsets.US_ASCII)) }
          helperStream = nonce to stream
          true
        } finally {
          if (helperStream?.second !== stream) runCatching { stream.close() }
        }
      }
      if (!started) return false
      withTimeoutOrNull(5_000) {
        HelperHub.connections.first { it?.asBinder()?.isBinderAlive == true }
      }
      attached = helperCapabilities() != null
      return attached
    } finally {
      HelperHub.revokeNonce(nonce)
      if (!attached) withContext(Dispatchers.IO + NonCancellable) { synchronized(adbLock) { closeHelperStream() } }
    }
  }

  private suspend fun clearPairing(): Boolean {
    destroy()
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

  private enum class ShellConnection { CONNECTED, UNAUTHORIZED, FAILED }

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
        } catch (_: Exception) {
          fallback
        } catch (_: LinkageError) {
          fallback
        }
      }
    }
  } ?: fallback

  private suspend fun discoverLocalPort(type: String, timeoutMs: Long): Int? =
    withTimeoutOrNull(timeoutMs) {
      val addresses = withContext(Dispatchers.IO) {
        runCatching {
          NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }.toSet()
        }.getOrDefault(emptySet())
      }
      val nsd = context.getSystemService(NsdManager::class.java)
      var discovery: NsdManager.DiscoveryListener? = null
      val watches = mutableMapOf<Pair<String, android.net.Network?>, () -> Unit>()
      try {
        suspendCancellableCoroutine<Int?> { continuation ->
          val queue = ArrayDeque<NsdServiceInfo>()
          var resolving = false
          fun accept(port: Int, hosts: List<InetAddress>): Boolean {
            if (!continuation.isActive || port !in 1..65535 ||
              hosts.none { it.isLoopbackAddress || it in addresses }) return false
            continuation.resume(port)
            return true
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
                    if (!accept(service.port, listOfNotNull(service.host))) resolveNext()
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
              handler.post { if (continuation.isActive) continuation.resume(null) }
            }
            override fun onServiceLost(service: NsdServiceInfo) {
              handler.post {
                if (Build.VERSION.SDK_INT >= 34) watches.remove(service.serviceName to service.network)?.invoke()
                else queue.removeAll { it.serviceName == service.serviceName }
              }
            }
            override fun onServiceFound(service: NsdServiceInfo) {
              handler.post {
                if (!continuation.isActive) return@post
                if (Build.VERSION.SDK_INT >= 34) {
                  val key = service.serviceName to service.network
                  if (key in watches || watches.size >= MAX_DISCOVERY_QUEUE) return@post
                  watchService(nsd, service, { info -> accept(info.port, info.hostAddresses) },
                    { watches.remove(key) })?.let { watches[key] = it }
                } else if (queue.size < MAX_DISCOVERY_QUEUE) {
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
            continuation.resume(null)
          }
        }
      } finally {
        discovery?.let { runCatching { nsd.stopServiceDiscovery(it) } }
        watches.values.toList().forEach { it() }
      }
    }

  @android.annotation.TargetApi(34)
  private fun watchService(nsd: NsdManager, service: NsdServiceInfo, update: (NsdServiceInfo) -> Unit,
    failed: () -> Unit): (() -> Unit)? {
    val callback = object : NsdManager.ServiceInfoCallback {
      override fun onServiceUpdated(info: NsdServiceInfo) = update(info)
      override fun onServiceInfoCallbackRegistrationFailed(code: Int) = failed()
      override fun onServiceLost() = Unit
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
    withContext(Dispatchers.IO) {
      synchronized(adbLock) {
        val ownsTlsContext = adb != null && tlsClient === adb
        disconnectLocked()
        if (ownsTlsContext) runCatching { clearTlsIdentity() }
      }
    }
  }

  private fun disconnectLocked() {
    closeHelperStream()
    adb?.let { runCatching { it.disconnect() } }
    adb = null
  }

  private fun closeHelperStream() {
    helperStream?.let { (nonce, stream) ->
      HelperHub.detach(nonce)
      runCatching { stream.close() }
    }
    helperStream = null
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

    private const val LOOPBACK = "127.0.0.1"
    private const val PAIRING_SERVICE = "_adb-tls-pairing._tcp."
    private const val CONNECT_SERVICE = "_adb-tls-connect._tcp."
    private val PAIRING_CODE = Regex("[0-9]{6}")
    private const val SHELL_STDOUT = 1
    private const val SHELL_EXIT = 3
    private const val MAX_SHELL_OUTPUT = 64 * 1024
    private const val MAX_DISCOVERY_QUEUE = 24
  }
}
