package expo.modules.phonecontrol

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

/** The bridge, notification receiver, and all session transitions run on the main thread. */
internal class PhoneControlPairingNotifier(
  private val context: Context,
  private val bridge: VirtualDisplayShellBridge,
  private val scope: CoroutineScope,
  private val emit: (Map<String, Any>) -> Unit,
) {
  private val manager = context.getSystemService(NotificationManager::class.java)
  private val session = Uri.Builder().scheme("cherry-pairing").authority(context.packageName)
    .appendPath(UUID.randomUUID().toString()).build()
  private var discovery: Job? = null
  private var submission: Job? = null
  private var pairingPort: Int? = null
  private var alerts = 0
  private var accepting = true
  private var readyNotification = false

  fun start() {
    active?.stop()
    active = this
    val name = context.getString(R.string.phone_control_pairing_channel)
    val posted = try {
      manager.createNotificationChannels(listOf(
        NotificationChannel(QUIET_CHANNEL, context.getString(R.string.phone_control_pairing_title),
          NotificationManager.IMPORTANCE_LOW),
        NotificationChannel(READY_CHANNEL, name, NotificationManager.IMPORTANCE_HIGH),
      ))
      show(R.string.phone_control_pairing_searching)
    } catch (_: SecurityException) {
      false
    }
    status("searching", if (posted) null else "notifications_unavailable")
    search()
  }

  private fun search(prompt: Int = R.string.phone_control_pairing_reply) {
    discovery = scope.launch {
      pairingPort = bridge.discoverPairingPort()
      if (pairingPort == null) {
        status("failed", "pairing_service_unavailable")
        show(R.string.phone_control_pairing_not_found)
        return@launch
      }
      status("code_ready")
      readyNotification = true
      manager.cancel(QUIET_ID)
      show(prompt, alert = true)
      while (alerts < MAX_ALERTS) {
        delay(20_000)
        // Honor a dismissal even if Android keeps the process alive.
        if (!runCatching { manager.activeNotifications.any { it.id == READY_ID } }.getOrDefault(false)) break
        show(prompt, alert = true)
      }
    }
  }

  fun submit(intent: Intent): Job? {
    if (this !== active || intent.action != REPLY || intent.data != session || !accepting ||
      context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return null
    val postedPort = intent.getIntExtra(PORT, 0)
    if (postedPort != 0 && postedPort != pairingPort) return null
    val code = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CODE)?.toString()?.trim()
    if (code == null || !Regex("[0-9]{6}").matches(code)) {
      status("failed", "invalid_pairing_code")
      show(R.string.phone_control_pairing_invalid)
      return null
    }
    discovery?.cancel()
    accepting = false
    status("pairing")
    show(R.string.phone_control_pairing_working)
    return scope.launch {
      val result = try {
        bridge.pairAndConnect(code, pairingPort, null, resetPairing = false,
          onConnecting = { status("connecting") })
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (_: Exception) {
        emptyMap()
      }
      if (result["connected"] == true) {
        status("connected")
        show(if (bridge.supportsVirtualDisplay) R.string.phone_control_pairing_success
          else R.string.phone_control_pairing_connected)
      } else {
        accepting = true
        pairingPort = null
        status("failed", result["message"] as? String ?: "pairing_failed")
        val prompt = if (result["paired"] == true) R.string.phone_control_pairing_connect_error
          else R.string.phone_control_pairing_invalid
        show(prompt)
        search(prompt)
      }
    }.also { submission = it }
  }

  fun stop(emitIdle: Boolean = true): List<Job> {
    if (active !== this) return emptyList()
    active = null
    discovery?.cancel()
    submission?.cancel()
    manager.cancel(QUIET_ID)
    manager.cancel(READY_ID)
    pairingPort = null
    if (emitIdle) status("idle")
    return listOfNotNull(discovery, submission)
  }

  private fun status(phase: String, message: String? = null) = emit(buildMap {
    put("phase", phase)
    put("updatedAt", System.currentTimeMillis())
    pairingPort?.let { put("pairingPort", it) }
    message?.let { put("message", it) }
  })

  private fun show(message: Int, alert: Boolean = false): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
    val id = if (readyNotification) READY_ID else QUIET_ID
    val channel = if (readyNotification) READY_CHANNEL else QUIET_CHANNEL
    if (!manager.areNotificationsEnabled() ||
      manager.getNotificationChannel(channel)?.importance == NotificationManager.IMPORTANCE_NONE) return false
    val shouldAlert = alert && alerts < MAX_ALERTS
    val builder = Notification.Builder(context, channel)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(context.getString(R.string.phone_control_pairing_title))
      .setContentText(context.getString(message))
      .setStyle(Notification.BigTextStyle().bigText(context.getString(message)))
      .setVisibility(Notification.VISIBILITY_SECRET)
      .setShowWhen(false)
      .setOnlyAlertOnce(!shouldAlert)
      .setTimeoutAfter(if (!accepting && message != R.string.phone_control_pairing_working) 8_000L else 150_000L)
    if (accepting) {
      val intent = Intent(context, PairingCodeReceiver::class.java).setAction(REPLY).setData(session)
        .putExtra(PORT, pairingPort ?: 0)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
      val hint = context.getString(R.string.phone_control_pairing_reply)
      val action = Notification.Action.Builder(null, hint, pending)
        .addRemoteInput(RemoteInput.Builder(CODE).setLabel(hint).build())
        .setAllowGeneratedReplies(false)
      if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(true)
      builder.addAction(action.build())
    }
    return try {
      manager.notify(id, builder.build())
      if (shouldAlert) alerts++
      true
    } catch (_: SecurityException) {
      false
    }
  }

  companion object {
    var active: PhoneControlPairingNotifier? = null
      private set
    private const val QUIET_CHANNEL = "phone_control_pairing"
    private const val READY_CHANNEL = "phone_control_pairing_code"
    internal const val QUIET_ID = 0x504301
    internal const val READY_ID = 0x504302
    private const val MAX_ALERTS = 3
    private const val REPLY = "expo.modules.phonecontrol.PAIRING_REPLY"
    private const val PORT = "pairingPort"
    private const val CODE = "pairingCode"
  }
}
