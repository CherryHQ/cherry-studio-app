package expo.modules.phonecontrol

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Restores wireless shell helper and zombie AccessibilityService cleanly after device reboot,
 * unlock, or app update — strictly gated on user opt-in, single-flight deduplicated, and backed
 * by a Wi-Fi-aware retry loop.
 */
class PhoneControlBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (Build.VERSION.SDK_INT < 31) return
    val action = intent.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED &&
      action != Intent.ACTION_MY_PACKAGE_REPLACED &&
      action != Intent.ACTION_USER_UNLOCKED
    ) return
    val app = context.applicationContext
    val unlocked = runCatching { app.getSystemService(UserManager::class.java)?.isUserUnlocked == true }.getOrDefault(false)
    if (!unlocked) return

    val coordinator = PhoneControlBridgeHost.getOrCreate(app)
    if (!coordinator.isBootRestoreEnabled || !coordinator.isPaired) return
    if (!restoreInFlight.compareAndSet(false, true)) return

    val pending = goAsync()
    val restoreJob = PhoneControlBridgeHost.scope.launch(Dispatchers.IO) {
      try {
        HelperHub.init(app)
        if (accessibilityBindingStatus(app) == "enabled_not_running" && hasWriteSecureSettings(app)) {
          repairAccessibilityDirect(app)
        }
        // Wait for Wi-Fi to come up after boot/unlock with bounded backoff (~45s total budget).
        val delaysMs = longArrayOf(0L, 2_000L, 4_000L, 6_000L, 8_000L, 10_000L, 15_000L)
        for (waitMs in delaysMs) {
          if (waitMs > 0L) delay(waitMs)
          if (!coordinator.isBootRestoreEnabled || !coordinator.isPaired) break
          if (HelperHub.shell != null) break
          if (!coordinator.isWifiConnected()) continue
          if (coordinator.reconnectHelperIfPaired()) break
        }
      } finally {
        restoreInFlight.set(false)
      }
    }

    // Hold the BroadcastReceiver within Android's safe budget (~8.5s) while allowing the
    // process-scoped restoreJob to finish if Wi-Fi comes up shortly afterward.
    PhoneControlBridgeHost.scope.launch(Dispatchers.Main.immediate) {
      try {
        withTimeoutOrNull(8_500L) { restoreJob.join() }
      } finally {
        pending.finish()
      }
    }
  }

  companion object {
    private val restoreInFlight = AtomicBoolean(false)
  }
}
