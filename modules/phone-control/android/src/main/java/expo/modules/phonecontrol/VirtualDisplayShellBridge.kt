package expo.modules.phonecontrol

import android.app.ActivityManager
import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.Display
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.AdbAuthenticationFailedException
import io.github.muntashirakon.adb.AdbPairingRequiredException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.DataInputStream
import java.net.InetAddress
import java.net.NetworkInterface
import java.nio.ByteBuffer
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

@Suppress("DEPRECATION") // NSD resolveService and real display dimensions work on all supported APIs.
internal class VirtualDisplayShellBridge(private val context: Context) {
  private val displayManager = context.getSystemService(DisplayManager::class.java)
  private val handler = Handler(Looper.getMainLooper())
  private val pairingPreferences = context.getSharedPreferences("phone_control_pairing", Context.MODE_PRIVATE)
  private var activeDisplay: VirtualDisplay? = null
  private var reader: ImageReader? = null
  private var frame: Image? = null
  private var frameTime = 0L
  private var independentFocus = false
  private var imeIsolation = false
  private var keepAwake: Runnable? = null
  private var screenWakeLock: PowerManager.WakeLock? = null
  private var pairing = false
  @Volatile private var closed = false
  @Volatile private var adb: LocalAdbClient? = null

  val displayId: Int? get() = activeDisplay?.display?.takeIf { it.isValid }?.displayId

  val supportsVirtualDisplay: Boolean
    get() = Build.VERSION.SDK_INT >= 31 &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_ACTIVITIES_ON_SECONDARY_DISPLAYS)

  suspend fun isShellConnected(): Boolean = !pairing && withContext(Dispatchers.IO) {
    adb?.isConnected == true
  }

  fun status(): Map<String, Any?> = mapOf(
    "displayId" to displayId,
    "independentFocusSupported" to (displayId != null && independentFocus),
    "imeIsolationSupported" to (displayId != null && imeIsolation),
  )

  fun size(displayId: Int): Point? =
    displayManager.getDisplay(displayId)?.let { display -> Point().also(display::getRealSize) }

  fun create(options: Map<String, Any?>): Map<String, Any?> {
    if (!supportsVirtualDisplay || displayId != null || closed) return status()
    destroy()
    val defaultSize = size(Display.DEFAULT_DISPLAY) ?: return status()
    val width = (options["width"] as? Number)?.toInt() ?: defaultSize.x
    val height = (options["height"] as? Number)?.toInt() ?: defaultSize.y
    val density = (options["densityDpi"] as? Number)?.toInt() ?: context.resources.displayMetrics.densityDpi
    if (width !in 1..4096 || height !in 1..4096 || density !in 72..1000) return status()

    val target = try {
      ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
    } catch (_: RuntimeException) {
      return status()
    }
    reader = target
    try {
      val callback = object : VirtualDisplay.Callback() {
        override fun onStopped() {
          if (reader === target) destroy()
        }
      }
      val baseFlags = DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or
        DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL
      val trustedDisplay = if (Build.VERSION.SDK_INT >= 34) {
        val trustedFlags = baseFlags or VIRTUAL_DISPLAY_FLAG_TRUSTED or
          VIRTUAL_DISPLAY_FLAG_OWN_FOCUS or VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP or
          VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED
        try {
          displayManager.createVirtualDisplay(
            "Cherry Phone Control", width, height, density, target.surface, trustedFlags, callback, handler,
          )
        } catch (_: SecurityException) {
          null
        }
      } else null
      independentFocus = trustedDisplay != null
      val display = trustedDisplay ?: displayManager.createVirtualDisplay(
        "Cherry Phone Control", width, height, density, target.surface, baseFlags, callback, handler,
      )
      if (display == null) {
        destroy()
        return status()
      }
      activeDisplay = display
      val id = display.display.displayId
      target.setOnImageAvailableListener({ source ->
        if (reader === source) {
          // Free the previously held buffer before asking ImageReader to discard queued frames.
          frame?.close()
          frame = runCatching { source.acquireLatestImage() }.getOrNull()
          frameTime = SystemClock.elapsedRealtime()
        }
      }, handler)
      imeIsolation = independentFocus && isolateIme(id)
      if (options["keepScreenAwake"] != false) startKeepAwake(display.display)
    } catch (_: RuntimeException) {
      destroy()
    }
    return status()
  }

  fun destroy() {
    keepAwake?.let(handler::removeCallbacks)
    keepAwake = null
    screenWakeLock?.takeIf { it.isHeld }?.release()
    screenWakeLock = null
    activeDisplay?.release()
    activeDisplay = null
    reader?.setOnImageAvailableListener(null, null)
    frame?.close()
    frame = null
    reader?.close()
    reader = null
    independentFocus = false
    imeIsolation = false
    PhoneControlAccessibilityService.watchedVirtualPackage = null
  }

  suspend fun capture(displayId: Int, notBefore: Long): String? {
    if (withTimeoutOrNull(240) {
        while (displayId == this@VirtualDisplayShellBridge.displayId && (frame == null || frameTime < notBefore)) {
          delay(24)
        }
        displayId == this@VirtualDisplayShellBridge.displayId
      } != true) return null
    val image = frame ?: return null
    val plane = image.planes.firstOrNull() ?: return null
    val width = image.width
    val pixels = plane.buffer.duplicate().apply { rewind() }
    val rowBytes = width * plane.pixelStride
    if (plane.pixelStride != 4 || pixels.limit() < (image.height - 1) * plane.rowStride + rowBytes) return null
    val packedPixels = if (plane.rowStride == rowBytes) pixels else {
      ByteBuffer.allocateDirect(rowBytes * image.height).apply {
        for (row in 0 until image.height) {
          val start = row * plane.rowStride
          pixels.limit(start + rowBytes)
          pixels.position(start)
          put(pixels)
        }
        rewind()
      }
    }
    val bitmap = Bitmap.createBitmap(width, image.height, Bitmap.Config.ARGB_8888)
    try {
      bitmap.copyPixelsFromBuffer(packedPixels)
      return withContext(Dispatchers.Default) {
        if (isBlankFrame(bitmap)) null else encodePhoneControlJpeg(bitmap)
      }
    } finally {
      bitmap.recycle()
    }
  }

  private fun isBlankFrame(bitmap: Bitmap): Boolean {
    val tolerance = 8
    var minAlpha = 255
    var maxAlpha = 0
    for (row in 1..8) {
      val y = row * bitmap.height / 9
      for (column in 1..8) {
        val pixel = bitmap.getPixel(column * bitmap.width / 9, y)
        val alpha = Color.alpha(pixel)
        if (alpha > tolerance && maxOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel)) > tolerance) {
          return false
        }
        minAlpha = minOf(minAlpha, alpha)
        maxAlpha = maxOf(maxAlpha, alpha)
        if (maxAlpha - minAlpha > tolerance) return false
      }
    }
    return true
  }

  suspend fun launch(intent: Intent, requestedDisplay: Int, activityContext: Context): Boolean {
    if (requestedDisplay != Display.DEFAULT_DISPLAY && requestedDisplay != displayId) return false
    val manager = context.getSystemService(ActivityManager::class.java)
    val options = ActivityOptions.makeBasic().setLaunchDisplayId(requestedDisplay)
    try {
      if (manager.isActivityStartAllowedOnDisplay(activityContext, requestedDisplay, intent)) {
        activityContext.startActivity(intent, options.toBundle())
        return true
      }
    } catch (_: SecurityException) {
      // The app may be barred from launching an activity on a secondary display.
    } catch (_: android.content.ActivityNotFoundException) {
      return false
    }

    if (requestedDisplay == Display.DEFAULT_DISPLAY) return false
    val component = intent.component?.flattenToShortString() ?: return false
    if (!SAFE_COMPONENT.matches(component)) return false
    return shellCommandSucceeded(
      "am start --display $requestedDisplay -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n '$component'",
    )
  }

  suspend fun sendBack(requestedDisplay: Int): Boolean {
    if (requestedDisplay != displayId) return false
    return shellCommandSucceeded("input -d $requestedDisplay keyevent KEYCODE_BACK")
  }

  suspend fun sendTap(requestedDisplay: Int, x: Int, y: Int): Boolean {
    if (requestedDisplay != displayId) return false
    val size = size(requestedDisplay) ?: return false
    if (!isWithinDisplay(size, x, y)) return false
    return shellCommandSucceeded("input -d $requestedDisplay tap $x $y")
  }

  suspend fun sendSwipe(requestedDisplay: Int, x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean {
    if (requestedDisplay != displayId || durationMs !in 1..5_000) return false
    val size = size(requestedDisplay) ?: return false
    if (!isWithinDisplay(size, x1, y1) || !isWithinDisplay(size, x2, y2)) return false
    return shellCommandSucceeded(
      "input -d $requestedDisplay swipe $x1 $y1 $x2 $y2 $durationMs",
      timeoutMs = maxOf(5_000L, durationMs + 2_000L),
    )
  }

  suspend fun sendHome(requestedDisplay: Int): Boolean {
    if (requestedDisplay != displayId) return false
    return shellCommandSucceeded("input -d $requestedDisplay keyevent KEYCODE_HOME")
  }

  private fun isWithinDisplay(size: Point, x: Int, y: Int): Boolean =
    x in 0 until size.x && y in 0 until size.y

  private suspend fun shellCommandSucceeded(command: String, timeoutMs: Long = 5_000): Boolean {
    if (pairing || closed) return false
    val client = adb ?: return false
    return withTimeoutOrNull(timeoutMs) {
      runInterruptible(Dispatchers.IO) {
        try {
          // These commands are fixed in Kotlin. The JS bridge never receives a shell command.
          client.openStream("shell,v2,raw:$command").use { stream ->
            val input = DataInputStream(stream.openInputStream())
            var bytesRemaining = MAX_SHELL_OUTPUT
            while (bytesRemaining > 0) {
              val channel = input.readUnsignedByte()
              val length = Integer.reverseBytes(input.readInt())
              if (length !in 0..bytesRemaining) return@runInterruptible false
              val buffer = ByteArray(length)
              input.readFully(buffer)
              if (channel == SHELL_EXIT) return@runInterruptible buffer.size == 1 && buffer[0] == 0.toByte()
              bytesRemaining -= length + 5
            }
            false
          }
        } catch (interrupted: InterruptedException) {
          throw interrupted
        } catch (_: Exception) {
          false
        }
      }
    } ?: false
  }

  suspend fun waitForPairingDialog(): Boolean = discoverLocalPort(PAIRING_SERVICE, 90_000) != null

  suspend fun pairAndConnect(
    code: String?,
    requestedPairingPort: Int?,
    requestedConnectPort: Int?,
    resetPairing: Boolean,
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
      if (code == null && requestedConnectPort == null && withContext(Dispatchers.IO) { adb?.isConnected == true }) {
        return pairingResult(true, true, method = "existing_shell")
      }
      var paired = pairingPreferences.getBoolean("paired", false)
      if (!paired && code == null && requestedConnectPort == null) {
        return pairingResult(false, false, "manual_pairing_required")
      }
      if (code != null) {
        val port = discoverLocalPort(PAIRING_SERVICE, 3_500, requestedPairingPort) ?: requestedPairingPort
          ?: return pairingResult(false, false, "pairing_service_unavailable")
        paired = runAdbIo(false) { it.pair(LOOPBACK, port, code) }
        if (!paired) return pairingResult(false, false, "pairing_failed", "manual_code")
        pairingPreferences.edit().putBoolean("paired", true).apply()
      }
      val method = if (code == null) "existing_shell" else "manual_code"
      val port = requestedConnectPort ?: discoverLocalPort(CONNECT_SERVICE, 6_000)
        ?: pairingPreferences.getInt("lastConnectPort", 0).takeIf { it in 1..65535 }
        ?: return pairingResult(paired, false, "connect_service_unavailable", method)
      return when (connectShell(port, paired)) {
        ShellConnection.CONNECTED -> {
          pairingPreferences.edit().putBoolean("paired", true).putInt("lastConnectPort", port).apply()
          pairingResult(true, true, method = method)
        }
        ShellConnection.UNAUTHORIZED -> {
          pairingPreferences.edit().putBoolean("paired", false).apply()
          pairingResult(false, false, "pairing_unauthorized", method)
        }
        ShellConnection.FAILED -> pairingResult(paired, false, "shell_connection_failed", method)
      }
    } finally {
      pairing = false
    }
  }

  private suspend fun clearPairing(): Boolean = withContext(Dispatchers.IO) {
    disconnect()
    pairingPreferences.edit().remove("paired").remove("lastConnectPort").apply()
    runCatching {
      KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(KEY_ALIAS)
    }.isSuccess
  }

  private enum class ShellConnection { CONNECTED, UNAUTHORIZED, FAILED }

  private suspend fun connectShell(port: Int, paired: Boolean): ShellConnection {
    // A first manual TCP connection can show Android's public-key approval dialog.
    val timeoutSeconds = if (paired) 5L else 20L
    return runAdbIo(ShellConnection.FAILED, timeoutMs = TimeUnit.SECONDS.toMillis(timeoutSeconds) + 3_000) { client ->
      client.disconnect()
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

  private suspend fun <T> runAdbIo(fallback: T, timeoutMs: Long = 8_000, operation: (LocalAdbClient) -> T): T =
    withTimeoutOrNull(timeoutMs) {
      runInterruptible(Dispatchers.IO) {
        try {
          if (closed) return@runInterruptible fallback
          val client = adb ?: LocalAdbClient().also { adb = it }
          if (closed) {
            client.disconnect()
            return@runInterruptible fallback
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
    } ?: fallback

  private suspend fun discoverLocalPort(type: String, timeoutMs: Long, requestedPort: Int? = null): Int? =
    withTimeoutOrNull(timeoutMs) {
      val addresses = withContext(Dispatchers.IO) {
        runCatching {
          NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }.toSet()
        }.getOrDefault(emptySet())
      }
      val nsd = context.getSystemService(NsdManager::class.java)
      var discovery: NsdManager.DiscoveryListener? = null
      try {
        suspendCancellableCoroutine<Int?> { continuation ->
          val queue = ArrayDeque<NsdServiceInfo>()
          var resolving = false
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
                    val host: InetAddress? = service.host
                    val local = host != null && (host.isLoopbackAddress || host in addresses)
                    if (continuation.isActive && local && service.port in 1..65535 &&
                      (requestedPort == null || requestedPort == service.port)) {
                      continuation.resume(service.port)
                    } else {
                      resolveNext()
                    }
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
            override fun onServiceLost(service: NsdServiceInfo) = Unit
            override fun onServiceFound(service: NsdServiceInfo) {
              handler.post {
                if (!continuation.isActive || queue.size >= MAX_DISCOVERY_QUEUE) return@post
                queue.addLast(service)
                resolveNext()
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
      }
    }

  private fun isolateIme(id: Int): Boolean = runCatching {
    // Android's display IME policy is owned by WindowManager, and remains permission gated.
    val global = Class.forName("android.view.WindowManagerGlobal")
    val service = global.getMethod("getWindowManagerService").invoke(null)
    val windowManager = Class.forName("android.view.IWindowManager")
    windowManager.getMethod("setDisplayImePolicy", Integer.TYPE, Integer.TYPE).invoke(service, id, DISPLAY_IME_POLICY_HIDE)
  }.isSuccess

  private fun startKeepAwake(display: Display) {
    val hasPowerPermission = listOf("android.permission.DEVICE_POWER", "android.permission.USER_ACTIVITY")
      .any { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    val power = context.createDisplayContext(display).getSystemService(PowerManager::class.java)
    val userActivity = if (hasPowerPermission) runCatching {
      PowerManager::class.java.getMethod("userActivity", java.lang.Long.TYPE, Integer.TYPE, Integer.TYPE)
    }.getOrNull() else null
    if (userActivity == null) {
      holdScreenWakeLock(power)
      return
    }
    val callback = object : Runnable {
      override fun run() {
        if (displayId != display.displayId || !display.isValid) return
        val accepted = runCatching { userActivity.invoke(power, SystemClock.uptimeMillis(), 0, 0) }.isSuccess
        if (accepted) handler.postDelayed(this, 4_000)
        else holdScreenWakeLock(power)
      }
    }
    keepAwake = callback
    handler.post(callback)
  }

  private fun holdScreenWakeLock(power: PowerManager) {
    screenWakeLock = runCatching {
      power.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK, "Cherry:PhoneControl").apply {
        setReferenceCounted(false)
        acquire()
      }
    }.getOrNull()
  }

  fun close() {
    closed = true
    destroy()
  }

  suspend fun disconnect() = withContext(Dispatchers.IO) {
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

  private class LocalAdbClient : AbsAdbConnectionManager() {
    private val identity: KeyStore.PrivateKeyEntry

    init {
      val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      if (!keyStore.containsAlias(KEY_ALIAS)) {
        val spec = KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
          .setKeySize(2048)
          // libadb supplies its own RSA padding for the legacy TCP authentication challenge.
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setDigests(
            KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512,
          )
          .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
          .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").apply {
          initialize(spec)
          generateKeyPair()
        }
      }
      identity = keyStore.getEntry(KEY_ALIAS, null) as KeyStore.PrivateKeyEntry
      setApi(Build.VERSION.SDK_INT)
      setHostAddress(LOOPBACK)
    }

    override fun getPrivateKey(): PrivateKey = identity.privateKey
    override fun getCertificate(): Certificate = identity.certificate
    override fun getDeviceName(): String = "Cherry Phone Control"
  }

  companion object {
    private const val LOOPBACK = "127.0.0.1"
    private const val KEY_ALIAS = "cherry_phone_control_adb"
    private const val PAIRING_SERVICE = "_adb-tls-pairing._tcp."
    private const val CONNECT_SERVICE = "_adb-tls-connect._tcp."
    private val PAIRING_CODE = Regex("[0-9]{6}")
    private val SAFE_COMPONENT = Regex("[a-zA-Z0-9_.]+/[a-zA-Z0-9_.$]+")
    private const val SHELL_EXIT = 3
    private const val MAX_SHELL_OUTPUT = 64 * 1024
    private const val MAX_DISCOVERY_QUEUE = 24
    // These Android 14 system flags are absent from the public SDK stubs.
    private const val VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL = 1 shl 8
    private const val VIRTUAL_DISPLAY_FLAG_TRUSTED = 1 shl 10
    private const val VIRTUAL_DISPLAY_FLAG_OWN_DISPLAY_GROUP = 1 shl 11
    private const val VIRTUAL_DISPLAY_FLAG_OWN_FOCUS = 1 shl 14
    private const val VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED = 1 shl 16
    private const val DISPLAY_IME_POLICY_HIDE = 2
  }
}
