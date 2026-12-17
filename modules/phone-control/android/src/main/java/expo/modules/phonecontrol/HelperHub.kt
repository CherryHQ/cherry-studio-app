package expo.modules.phonecontrol

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.Process
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom

internal object HelperHub {
  private const val PREFS_NAME = "phone_control_handoff_nonces"
  private const val KEY_RESUME = "resume"
  private const val KEY_USB = "usb"
  private const val KEY_USB_AT = "usbAt"
  private const val LAUNCH_NONCE_TTL_MS = 120_000L
  private const val USB_NONCE_TTL_MS = 24L * 60L * 60L * 1_000L
  private const val MAX_PENDING_NONCES = 4
  private const val PRIMARY_STORAGE = "/storage/emulated/0/"
  private const val USB_SCRIPT_NAME = "usb-start.sh"
  private const val TCPIP_PORT = 5555

  private val random = SecureRandom()
  private val pendingLaunch = LinkedHashMap<String, Long>()
  private val appDeathToken = Binder()
  private val connection = MutableStateFlow<IPhoneControlShell?>(null)
  private var prefs: SharedPreferences? = null
  private var attachedNonce: String? = null

  val connections = connection.asStateFlow()
  val shell: IPhoneControlShell?
    get() = connection.value?.takeIf { it.asBinder().isBinderAlive }

  data class AttachResult(val appDeathToken: IBinder, val nextNonce: String)
  data class HelperLaunch(val detached: String, val usb: String)

  @Synchronized
  fun init(context: Context) {
    if (prefs == null) {
      prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }
  }

  @Synchronized
  fun issueNonce(): String {
    val now = SystemClock.elapsedRealtime()
    pendingLaunch.entries.removeAll { it.value <= now }
    if (pendingLaunch.size >= MAX_PENDING_NONCES) pendingLaunch.remove(pendingLaunch.keys.first())
    return randomNonce().also { pendingLaunch[it] = now + LAUNCH_NONCE_TTL_MS }
  }

  @Synchronized
  fun issueUsbNonce(context: Context): String {
    init(context)
    val store = prefs
    val nowWall = System.currentTimeMillis()
    val existing = store?.getString(KEY_USB, null)?.takeIf(PhoneControlProtocol.noncePattern::matches)
    val existingAt = store?.getLong(KEY_USB_AT, 0L) ?: 0L
    if (existing != null && nowWall - existingAt in 0L..(USB_NONCE_TTL_MS / 2L)) {
      return existing
    }
    val fresh = randomNonce()
    store?.edit()?.putString(KEY_USB, fresh)?.putLong(KEY_USB_AT, nowWall)?.commit()
    return fresh
  }

  @Synchronized
  fun revokeNonce(nonce: String) {
    pendingLaunch.remove(nonce)
  }

  @Synchronized
  fun attach(context: Context, nonce: String, binder: IBinder, callingPid: Int): AttachResult? {
    init(context)
    if (!binder.isBinderAlive || callingPid <= 0) return null
    val nowElapsed = SystemClock.elapsedRealtime()
    val nowWall = System.currentTimeMillis()
    pendingLaunch.entries.removeAll { it.value <= nowElapsed }

    val matchedLaunch = pendingLaunch.keys.firstOrNull { constantTimeEquals(it, nonce) }
    val store = prefs
    val persistedResume = store?.getString(KEY_RESUME, null)?.takeIf(PhoneControlProtocol.noncePattern::matches)
    val persistedUsb = store?.getString(KEY_USB, null)?.takeIf(PhoneControlProtocol.noncePattern::matches)
    val persistedUsbAt = store?.getLong(KEY_USB_AT, 0L) ?: 0L
    val validUsb = persistedUsb?.takeIf { nowWall - persistedUsbAt in 0L..USB_NONCE_TTL_MS }

    val matched = matchedLaunch != null ||
      constantTimeEquals(nonce, persistedResume) ||
      constantTimeEquals(nonce, validUsb)
    if (!matched) return null

    val candidate = IPhoneControlShell.Stub.asInterface(binder) ?: return null
    // Verify Binder lives in the exact calling shell PID (prevents BinderElsewhere spoofing).
    val reportedPid = runCatching { candidate.pid }.getOrDefault(-1)
    if (reportedPid != callingPid) return null

    val previous = connection.value
    val nextNonce = randomNonce()
    try {
      binder.linkToDeath({ onDeath(binder) }, 0)
      pendingLaunch.clear()
      store?.edit()
        ?.putString(KEY_RESUME, nextNonce)
        ?.remove(KEY_USB)
        ?.remove(KEY_USB_AT)
        ?.commit()
      attachedNonce = nextNonce
      connection.value = candidate
      if (previous != null && previous.asBinder() !== binder) {
        runCatching { previous.shutdown() }
      }
      return AttachResult(appDeathToken, nextNonce)
    } catch (_: android.os.RemoteException) {
      return null
    }
  }

  @Synchronized
  private fun onDeath(binder: IBinder) {
    if (connection.value?.asBinder() === binder) {
      attachedNonce = null
      connection.value = null
    }
  }

  @Synchronized
  fun resetHelper(context: Context? = null, shutdown: Boolean = true) {
    context?.let(::init)
    pendingLaunch.clear()
    if (shutdown) {
      prefs?.edit()?.remove(KEY_RESUME)?.remove(KEY_USB)?.remove(KEY_USB_AT)?.commit()
      // shutdown is one-way. An already dead helper has no resources left to release.
      runCatching { shell?.shutdown() }
    }
    attachedNonce = null
    connection.value = null
  }

  @Suppress("DEPRECATION")
  fun buildHelperLaunchCommand(context: Context, nonce: String): HelperLaunch {
    require(PhoneControlProtocol.noncePattern.matches(nonce))
    val packageName = context.packageName
    val fingerprint = context.packageManager.getPackageInfo(
      packageName, signingCertificateFlags(),
    ).signerFingerprint() ?: error("Missing Cherry signing certificate")
    val apk = context.applicationInfo.sourceDir
    val processName = PhoneControlProtocol.processName(packageName)
    val classpath = "CLASSPATH=${shellQuote(apk)}"
    val invoke = "setsid app_process /system/bin " +
      "--nice-name=${shellQuote(processName)} ${PhoneControlProtocol.HELPER_CLASS} " +
      "${shellQuote(packageName)} ${Process.myUid()} ${shellQuote(fingerprint)}"
    // Keep the exec: stream alive via `read _` until Cherry receives the Binder handoff and closes the stream.
    val detached = "IFS= read -r nonce || exit 1\n" +
      "(printf '%s\\n' \"\$nonce\" | $classpath $invoke >/dev/null 2>&1 &); read _"
    val usbCmd = writeUsbStartScript(context)
      ?: "printf '%s\\n' ${shellQuote(nonce)} | adb shell -T ${shellQuote(detached)}"
    return HelperLaunch(detached, usbCmd)
  }

  @Suppress("DEPRECATION")
  fun writeUsbStartScript(context: Context): String? {
    val dir = context.getExternalFilesDir(null) ?: return null
    val scriptFile = File(dir, USB_SCRIPT_NAME)
    val scriptPath = scriptFile.absolutePath
    val packageName = context.packageName
    val processName = PhoneControlProtocol.processName(packageName)
    val shortPath = if (scriptPath.startsWith(PRIMARY_STORAGE)) {
      "/sdcard/" + scriptPath.removePrefix(PRIMARY_STORAGE)
    } else {
      scriptPath
    }
    val userCommand = "adb tcpip $TCPIP_PORT; sleep 3; adb wait-for-device; adb shell sh $shortPath"
    val content = if (shell != null) {
      """
        |#!/system/bin/sh
        |# Written by Cherry Mobile. The phone helper is connected, so this file holds no start code.
        |if pidof ${shellQuote(processName)} >/dev/null 2>&1; then
        |  echo "Cherry phone helper is already running. Nothing to do."
        |else
        |  echo "Cherry phone helper is not running. Open Cherry once, then run: $userCommand"
        |  exit 1
        |fi
        |""".trimMargin()
    } else {
      val apk = context.applicationInfo.sourceDir
      val fingerprint = runCatching {
        context.packageManager.getPackageInfo(packageName, signingCertificateFlags()).signerFingerprint()
      }.getOrNull() ?: return null
      val usbNonce = issueUsbNonce(context)
      """
        |#!/system/bin/sh
        |# Written by Cherry Mobile. Starts the phone helper from a computer: $userCommand
        |if [ "${'$'}(id -u)" != "${Process.SHELL_UID}" ]; then
        |  echo "Run this from a computer over USB: $userCommand"
        |  exit 1
        |fi
        |if [ ! -f ${shellQuote(apk)} ]; then
        |  echo "Cherry Mobile was updated or reinstalled. Open Cherry once, then run this command again."
        |  exit 1
        |fi
        |n=${shellQuote(usbNonce)}
        |(printf '%s\n' "${'$'}n" | CLASSPATH=${shellQuote(apk)} nohup setsid app_process /system/bin --nice-name=${shellQuote(processName)} ${PhoneControlProtocol.HELPER_CLASS} ${shellQuote(packageName)} ${Process.myUid()} ${shellQuote(fingerprint)} >/dev/null 2>&1 &)
        |sleep 2
        |if pidof ${shellQuote(processName)} >/dev/null 2>&1; then
        |  echo "Cherry phone helper starting... Return to Cherry Mobile to confirm."
        |else
        |  echo "Cherry phone helper did not start. Open Cherry once, then run this command again."
        |  exit 1
        |fi
        |""".trimMargin()
    }
    return runCatching {
      scriptFile.writeText(content)
      userCommand
    }.getOrNull()
  }

  private fun randomNonce(): String = ByteArray(32).also(random::nextBytes).hex()

  private fun constantTimeEquals(a: String, b: String?): Boolean =
    b != null && MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
}

internal object PhoneControlProtocol {
  const val VERSION = 4
  const val HELPER_CLASS = "expo.modules.phonecontrol.PhoneControlHelperProcess"
  val packagePattern = Regex("[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+")
  val componentPattern = Regex("[A-Za-z0-9_.]+/[A-Za-z0-9_.\$]+")
  val noncePattern = Regex("[0-9a-f]{64}")
  val certPinPattern = Regex("[0-9a-f]{64}(?:,[0-9a-f]{64})*")

  fun authority(packageName: String): String = "$packageName.phonecontrol.handoff"
  fun processName(packageName: String): String = "$packageName:phonehelper"
}

internal fun shellQuote(value: String): String = "'" + value.replace("'", "'\\''") + "'"

@Suppress("DEPRECATION")
internal fun signingCertificateFlags(): Int =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
    PackageManager.GET_SIGNING_CERTIFICATES
  } else {
    PackageManager.GET_SIGNATURES
  }

@Suppress("DEPRECATION")
internal fun PackageInfo.signerFingerprint(): String? {
  val signers = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
    signingInfo?.apkContentsSigners?.takeIf { it.isNotEmpty() }
  } else {
    signatures?.takeIf { it.isNotEmpty() }
  } ?: return null
  return signers.map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).hex() }
    .sorted()
    .joinToString(",")
}

private fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }
