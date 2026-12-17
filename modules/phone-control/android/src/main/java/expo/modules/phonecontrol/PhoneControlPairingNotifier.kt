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
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.collectLatest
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
  private var readerJob: Job? = null
  private var submission: Job? = null
  private val readerSignals = MutableSharedFlow<Unit>(
    extraBufferCapacity = 1,
    onBufferOverflow = BufferOverflow.DROP_OLDEST,
  )
  private val triedCodes = mutableSetOf<String>()
  private var pairingPorts = emptyList<Int>()
  private val pairingPort get() = pairingPorts.firstOrNull()
  private var alerts = 0
  var accepting = true
    private set
  private var readyNotification = false

  fun start() {
    active?.stop()
    active = this
    val name = context.getString(R.string.phone_control_pairing_channel)
    val posted = try {
      // A previous app process may have left its pending intents behind.
      manager.cancel(QUIET_ID)
      manager.cancel(READY_ID)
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
    startAutoReader()
  }

  private fun startAutoReader() {
    readerJob?.cancel()
    PhoneControlAccessibilityService.pairingWindowListener = { readerSignals.tryEmit(Unit) }
    readerJob = scope.launch {
      readerSignals.tryEmit(Unit)
      readerSignals.collectLatest {
        delay(AUTO_READ_SETTLE_MS)
        if (active !== this@PhoneControlPairingNotifier || !accepting) return@collectLatest
        val accessibility = PhoneControlAccessibilityService.instance ?: return@collectLatest
        val windows = accessibility.readSettingsWindowTexts()
        val attempt = PhoneControlPairingScreen.selectAttempt(
          windows = windows,
          hasDiscoveredPort = pairingPorts.isNotEmpty(),
          triedCodes = triedCodes,
        ) ?: return@collectLatest
        val (code, screenPort) = attempt
        triedCodes += code
        Log.i(TAG, "Auto-read pairing dialog from Settings (screenPort=${screenPort != null}, discovered=${pairingPorts.size})")
        submitCode(code, explicitPort = screenPort, fromAutoRead = true)
      }
    }
  }

  private fun search(prompt: Int = R.string.phone_control_pairing_reply) {
    discovery?.cancel()
    discovery = scope.launch {
      val ports = bridge.discoverPairingPorts()
      if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
      pairingPorts = ports
      if (pairingPorts.isEmpty()) {
        val posted = show(R.string.phone_control_pairing_not_found)
        status("failed", if (posted) "pairing_service_unavailable" else "notifications_unavailable")
        return@launch
      }
      readerSignals.tryEmit(Unit)
      if (PhoneControlAccessibilityService.instance != null) {
        // Give accessibility auto-read a brief head start before alerting the user with a notification.
        delay(AUTO_READ_GRACE_MS)
        if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
      }
      if (!show(prompt, alert = true)) {
        status("failed", "notifications_unavailable")
        return@launch
      }
      manager.cancel(QUIET_ID)
      status("code_ready")
      while (alerts < MAX_ALERTS && accepting) {
        delay(20_000)
        if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
        // Honor a dismissal even if Android keeps the process alive.
        if (!runCatching { manager.activeNotifications.any { it.id == READY_ID } }.getOrDefault(false)) {
          stop()
          return@launch
        }
        if (!show(prompt, alert = true)) {
          status("failed", "notifications_unavailable")
          return@launch
        }
      }
      delay(NOTIFICATION_TIMEOUT_MS)
      if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
      status("failed", "pairing_timeout")
      stop(emitIdle = false)
    }
  }

  fun submit(intent: Intent): Job? {
    if (this !== active || intent.data != session || !accepting) return null
    if (intent.action == DISMISS) {
      stop()
      return null
    }
    if (intent.action != REPLY ||
      context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return null
    val postedPort = intent.getIntExtra(PORT, 0).takeIf { it in 1..65535 }
    val code = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CODE)?.toString()
      ?.filterNot(Char::isWhitespace)
    if (code == null || !Regex("[0-9]{6}").matches(code)) {
      status("failed", "invalid_pairing_code")
      show(R.string.phone_control_pairing_invalid)
      return null
    }
    triedCodes += code
    return submitCode(code, explicitPort = postedPort, fromAutoRead = false)
  }

  private fun submitCode(code: String, explicitPort: Int?, fromAutoRead: Boolean): Job {
    discovery?.cancel()
    accepting = false
    status("pairing")
    show(R.string.phone_control_pairing_working)
    val candidateObserved = (listOfNotNull(explicitPort) + pairingPorts).distinct()
    val method = if (fromAutoRead) "auto_dialog" else "manual_code"
    return scope.launch {
      val result = try {
        bridge.pairAndConnect(
          code,
          null,
          null,
          resetPairing = false,
          observedPairingPorts = candidateObserved,
          method = method,
          onConnecting = { status("connecting") },
        )
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (_: Exception) {
        emptyMap()
      }
      if (active !== this@PhoneControlPairingNotifier) return@launch
      if (result["connected"] == true) {
        if (PhoneControlAccessibilityService.pairingWindowListener != null) {
          PhoneControlAccessibilityService.pairingWindowListener = null
        }
        readerJob?.cancel()
        status("connected")
        show(if (bridge.supportsVirtualDisplay) R.string.phone_control_pairing_success
          else R.string.phone_control_pairing_connected)
        val accessibility = PhoneControlAccessibilityService.instance
        if (accessibility?.isSettingsInForeground() == true) {
          delay(RETURN_TO_APP_SETTLE_MS)
          if (active === this@PhoneControlPairingNotifier &&
            PhoneControlAccessibilityService.instance?.isSettingsInForeground() == true
          ) {
            accessibility.returnToCherry()
          }
        }
      } else {
        accepting = true
        val failureMessage = result["message"] as? String ?: "pairing_failed"
        if (failureMessage == "pairing_service_unavailable") pairingPorts = emptyList()
        status("failed", failureMessage)
        val prompt = if (result["paired"] == true) R.string.phone_control_pairing_connect_error
          else R.string.phone_control_pairing_invalid
        show(prompt)
        if (pairingPorts.isEmpty()) search(prompt)
        readerSignals.tryEmit(Unit)
      }
    }.also { submission = it }
  }

  fun stop(emitIdle: Boolean = true): List<Job> {
    if (active !== this) return emptyList()
    active = null
    PhoneControlAccessibilityService.pairingWindowListener = null
    discovery?.cancel()
    readerJob?.cancel()
    submission?.cancel()
    manager.cancel(QUIET_ID)
    manager.cancel(READY_ID)
    pairingPorts = emptyList()
    if (emitIdle) status("idle")
    return listOfNotNull(discovery, readerJob, submission)
  }

  private fun status(phase: String, message: String? = null) = emit(buildMap {
    put("phase", phase)
    put("updatedAt", System.currentTimeMillis())
    pairingPort?.let { put("pairingPort", it) }
    message?.let { put("message", it) }
  })

  private fun show(message: Int, alert: Boolean = false): Boolean = try {
    postNotification(message, alert)
  } catch (_: SecurityException) {
    false
  }

  private fun postNotification(message: Int, alert: Boolean): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
    val ready = alert || readyNotification
    val id = if (ready) READY_ID else QUIET_ID
    val channel = if (ready) READY_CHANNEL else QUIET_CHANNEL
    val importance = manager.getNotificationChannel(channel)?.importance ?: return false
    if (!manager.areNotificationsEnabled() || importance == NotificationManager.IMPORTANCE_NONE) return false
    val shouldAlert = alert && alerts < MAX_ALERTS
    val builder = Notification.Builder(context, channel)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(context.getString(R.string.phone_control_pairing_title))
      .setContentText(context.getString(message))
      .setStyle(Notification.BigTextStyle().bigText(context.getString(message)))
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setShowWhen(false)
      .setOnlyAlertOnce(!shouldAlert)
      .setTimeoutAfter(if (!accepting && message != R.string.phone_control_pairing_working) 8_000L else NOTIFICATION_TIMEOUT_MS)
    if (accepting) {
      val dismiss = Intent(context, PairingCodeReceiver::class.java).setAction(DISMISS).setData(session)
      builder.setDeleteIntent(PendingIntent.getBroadcast(context, id, dismiss, PendingIntent.FLAG_IMMUTABLE))
      val intent = Intent(context, PairingCodeReceiver::class.java).setAction(REPLY).setData(session)
        .putExtra(PORT, pairingPort ?: 0)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
      val hint = context.getString(R.string.phone_control_pairing_reply)
      val action = Notification.Action.Builder(null, hint, pending)
        .addRemoteInput(RemoteInput.Builder(CODE).setLabel(hint).setAllowFreeFormInput(true).build())
        .setAllowGeneratedReplies(false)
        .setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY)
      if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(false)
      builder.addAction(action.build())
    }
    manager.notify(id, builder.build())
    readyNotification = ready
    if (shouldAlert) alerts++
    return true
  }

  companion object {
    var active: PhoneControlPairingNotifier? = null
      private set

    fun notifyExpiredReply(context: Context, intent: Intent) {
      // Never recover a pairing code or start a new session on behalf of a dead process.
      if (intent.action != REPLY) return
      val launch = PhoneControlModule.pairingRetryIntent(context) ?: return
      val manager = context.getSystemService(NotificationManager::class.java)
      val retry = PendingIntent.getActivity(context, READY_ID, launch,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val message = context.getString(R.string.phone_control_pairing_retry)
      try {
        manager.cancel(QUIET_ID)
        manager.createNotificationChannel(NotificationChannel(READY_CHANNEL,
          context.getString(R.string.phone_control_pairing_channel), NotificationManager.IMPORTANCE_HIGH))
        val notification = Notification.Builder(context, READY_CHANNEL)
          .setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(context.getString(R.string.phone_control_pairing_title))
          .setContentText(message)
          .setStyle(Notification.BigTextStyle().bigText(message))
          .setContentIntent(retry)
          .setAutoCancel(true)
          .setVisibility(Notification.VISIBILITY_SECRET)
          .build()
        manager.notify(READY_ID, notification)
      } catch (_: SecurityException) {
        // Notification permission may have been revoked since the original reply action.
      }
    }

    private const val TAG = "CherryPhonePairing"
    private const val QUIET_CHANNEL = "phone_control_pairing"
    private const val READY_CHANNEL = "phone_control_pairing_code"
    internal const val QUIET_ID = 0x504301
    internal const val READY_ID = 0x504302
    private const val MAX_ALERTS = 3
    private const val AUTO_READ_GRACE_MS = 5_000L
    private const val AUTO_READ_SETTLE_MS = 300L
    private const val RETURN_TO_APP_SETTLE_MS = 350L
    private const val NOTIFICATION_TIMEOUT_MS = 300_000L
    private const val DISMISS = "expo.modules.phonecontrol.PAIRING_DISMISSED"
    private const val REPLY = "expo.modules.phonecontrol.PAIRING_REPLY"
    private const val PORT = "pairingPort"
    private const val CODE = "pairingCode"
  }
}
