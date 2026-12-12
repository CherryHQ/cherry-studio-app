package expo.modules.phonecontrol

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Binder
import android.os.IBinder
import android.os.Process
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.security.MessageDigest
import java.security.SecureRandom

internal object HelperHub {
  private const val NONCE_TTL_MS = 120_000L
  private const val MAX_PENDING_NONCES = 4
  private val random = SecureRandom()
  private val pending = LinkedHashMap<String, Long>()
  private val appDeathToken = Binder()
  private val connection = MutableStateFlow<IPhoneControlShell?>(null)
  private var attachedNonce: String? = null
  val connections = connection.asStateFlow()
  val shell: IPhoneControlShell?
    get() = connection.value?.takeIf { it.asBinder().isBinderAlive }

  @Synchronized
  fun issueNonce(): String {
    val now = SystemClock.elapsedRealtime()
    pending.entries.removeAll { it.value <= now }
    if (pending.size >= MAX_PENDING_NONCES) pending.remove(pending.keys.first())
    return ByteArray(32).also(random::nextBytes).hex().also { pending[it] = now + NONCE_TTL_MS }
  }

  @Synchronized
  fun revokeNonce(nonce: String) {
    pending.remove(nonce)
  }

  @Synchronized
  fun attach(nonce: String, binder: IBinder): IBinder? {
    val expires = pending.remove(nonce) ?: return null
    if (SystemClock.elapsedRealtime() >= expires || shell != null || !binder.isBinderAlive) return null
    val candidate = IPhoneControlShell.Stub.asInterface(binder) ?: return null
    try {
      binder.linkToDeath({ onDeath(binder) }, 0)
      attachedNonce = nonce
      connection.value = candidate
      return appDeathToken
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
  fun resetHelper(nonce: String? = null) {
    if (nonce == null) {
      pending.clear()
    } else {
      pending.remove(nonce)
      if (attachedNonce != nonce) return
    }
    // shutdown is one-way. An already dead helper has no resources left to release.
    runCatching { shell?.shutdown() }
    attachedNonce = null
    connection.value = null
  }

  @Suppress("DEPRECATION")
  fun buildHelperLaunchCommand(context: Context, nonce: String): HelperLaunch {
    require(PhoneControlProtocol.noncePattern.matches(nonce))
    val packageName = context.packageName
    val fingerprint = context.packageManager.getPackageInfo(
      packageName, PackageManager.GET_SIGNING_CERTIFICATES,
    ).signerFingerprint() ?: error("Missing Cherry signing certificate")
    val apk = context.applicationInfo.sourceDir
    val classpath = "CLASSPATH=${shellQuote(apk)}"
    val invoke = "/system/bin/app_process /system/bin " +
      "--nice-name=${shellQuote("$packageName:phonehelper")} ${PhoneControlProtocol.HELPER_CLASS} " +
      "${shellQuote(packageName)} ${Process.myUid()} $fingerprint"
    // Both transports deliver the nonce on stdin before the launcher releases its ADB descriptors.
    val detached = "IFS= read -r nonce || exit 1\n" +
      "(printf '%s\\n' \"\$nonce\" | $classpath /system/bin/setsid $invoke) </dev/null >/dev/null 2>&1 &"
    return HelperLaunch(detached, "printf '%s\\n' ${shellQuote(nonce)} | adb shell -T ${shellQuote(detached)}")
  }

  data class HelperLaunch(val detached: String, val usb: String)
}

internal object PhoneControlProtocol {
  const val VERSION = 3
  const val HELPER_CLASS = "expo.modules.phonecontrol.PhoneControlHelperProcess"
  val packagePattern = Regex("[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+")
  val componentPattern = Regex("[A-Za-z0-9_.]+/[A-Za-z0-9_.\$]+")
  val noncePattern = Regex("[0-9a-f]{64}")

  fun authority(packageName: String): String = "$packageName.phonecontrol.handoff"
}

internal fun shellQuote(value: String): String = "'" + value.replace("'", "'\\''") + "'"

internal fun PackageInfo.signerFingerprint(): String? =
  signingInfo?.apkContentsSigners?.singleOrNull()?.toByteArray()?.let {
    MessageDigest.getInstance("SHA-256").digest(it).hex()
  }

private fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }
