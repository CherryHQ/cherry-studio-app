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
import android.media.AudioAttributes
import android.media.RingtoneManager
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

/**
 * Guided pairing notification & Accessibility dialog auto-reader.
 * Hosted inside [PhoneControlBridgeHost] so it survives Activity recreation and cold RemoteInput replies.
 */
internal class PhoneControlPairingNotifier(
  private val context: Context,
  private val bridge: VirtualDisplayShellBridge,
  private val scope: CoroutineScope,
  private val emit: (Map<String, Any>) -> Unit,
) {
  private val app = context.applicationContext
  private val manager = app.getSystemService(NotificationManager::class.java)
  private val session = Uri.Builder().scheme("cherry-pairing").authority(app.packageName)
    .appendPath(UUID.randomUUID().toString()).build()
  private var discovery: Job? = null
  private var readerJob: Job? = null
  private var submission: Job? = null
  private val readerSignals = MutableSharedFlow<Unit>(
    extraBufferCapacity = 1,
    onBufferOverflow = BufferOverflow.DROP_OLDEST,
  )
  private val triedCodes = mutableSetOf<String>()
  private var pairingEndpoints = emptyList<AdbEndpoint>()
  private val pairingPort get() = pairingEndpoints.firstOrNull()?.port
  private var alerts = 0
  var accepting = true
    private set

  fun start() {
    active?.stop()
    active = this
    val posted = try {
      manager.cancel(NOTIFICATION_ID)
      ensurePairingChannel(app, manager)
      show(R.string.phone_control_pairing_searching, alert = false)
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
          hasDiscoveredPort = pairingEndpoints.isNotEmpty(),
          triedCodes = triedCodes,
        ) ?: return@collectLatest
        val (code, screenPort) = attempt
        triedCodes += code
        Log.i(TAG, "Auto-read pairing dialog from Settings (screenPort=${screenPort != null}, discovered=${pairingEndpoints.size})")
        submitCode(code, explicitPort = screenPort, fromAutoRead = true)
      }
    }
  }

  private fun search(prompt: Int = R.string.phone_control_pairing_reply) {
    discovery?.cancel()
    discovery = scope.launch {
      val endpoints = bridge.discoverPairingEndpoints()
      if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
      pairingEndpoints = endpoints
      if (pairingEndpoints.isEmpty()) {
        val posted = show(R.string.phone_control_pairing_not_found, alert = false)
        status("failed", if (posted) "pairing_service_unavailable" else "notifications_unavailable")
        return@launch
      }
      readerSignals.tryEmit(Unit)
      if (PhoneControlAccessibilityService.instance != null) {
        delay(AUTO_READ_GRACE_MS)
        if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
      }
      if (!show(prompt, alert = true)) {
        status("failed", "notifications_unavailable")
        return@launch
      }
      status("code_ready")
      while (alerts < MAX_ALERTS && accepting) {
        delay(20_000)
        if (active !== this@PhoneControlPairingNotifier || !accepting) return@launch
        if (!runCatching { manager.activeNotifications.any { it.id == NOTIFICATION_ID } }.getOrDefault(false)) {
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
    if (this !== active || intent.data != session) {
      if (intent.action == REPLY) notifyExpiredReply(app, intent)
      return null
    }
    if (!accepting) return null
    if (intent.action == DISMISS) {
      stop()
      return null
    }
    if (intent.action != REPLY) return null
    if (app.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) {
      // Clear Android's RemoteInput spinner cleanly without cancelling the live session.
      val prompt = if (pairingPort != null) R.string.phone_control_pairing_reply else R.string.phone_control_pairing_searching
      show(prompt, alert = false)
      return null
    }
    val postedPort = intent.getIntExtra(PORT, 0).takeIf { it in 1..65535 }
    val rawInput = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CODE)?.toString()
    val code = normalizePairingCode(rawInput)
    if (code == null) {
      status("failed", "invalid_pairing_code")
      show(R.string.phone_control_pairing_invalid, alert = true)
      return null
    }
    triedCodes += code
    return submitCode(code, explicitPort = postedPort, fromAutoRead = false)
  }

  private fun submitCode(code: String, explicitPort: Int?, fromAutoRead: Boolean): Job {
    discovery?.cancel()
    accepting = false
    status("pairing")
    show(R.string.phone_control_pairing_working, alert = false)
    val observed = buildList {
      if (explicitPort != null) {
        for (host in LocalAdbPortProbe.localHosts(app)) add(AdbEndpoint(host, explicitPort))
      }
      addAll(pairingEndpoints)
    }.distinct()
    val method = if (fromAutoRead) "auto_dialog" else "manual_code"
    return scope.launch {
      val result = try {
        bridge.pairAndConnect(
          code = code,
          requestedPairingPort = null,
          requestedConnectPort = null,
          resetPairing = false,
          observedPairingEndpoints = observed,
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
        show(
          if (bridge.supportsVirtualDisplay) R.string.phone_control_pairing_success
          else R.string.phone_control_pairing_connected,
          alert = false,
        )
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
        pairingEndpoints = emptyList()
        status("failed", failureMessage)
        val prompt = if (result["paired"] == true) R.string.phone_control_pairing_connect_error
        else R.string.phone_control_pairing_invalid
        show(prompt, alert = true)
        search(prompt)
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
    manager.cancel(NOTIFICATION_ID)
    pairingEndpoints = emptyList()
    if (emitIdle) status("idle")
    return listOfNotNull(discovery, readerJob, submission)
  }

  private fun status(phase: String, message: String? = null) = emit(buildMap {
    put("phase", phase)
    put("updatedAt", System.currentTimeMillis())
    pairingPort?.let { put("pairingPort", it) }
    message?.let { put("message", it) }
  })

  private fun show(message: Int, alert: Boolean): Boolean = try {
    postNotification(message, alert)
  } catch (_: SecurityException) {
    false
  }

  private fun postNotification(message: Int, alert: Boolean): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false
    val importance = manager.getNotificationChannel(CHANNEL_ID)?.importance ?: return false
    if (!manager.areNotificationsEnabled() || importance == NotificationManager.IMPORTANCE_NONE) return false
    val shouldAlert = alert && alerts < MAX_ALERTS
    val contentIntent = PhoneControlModule.pairingRetryIntent(app)?.let {
      PendingIntent.getActivity(app, NOTIFICATION_ID, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    // Single IMPORTANCE_HIGH channel + GROUP_ALERT_SUMMARY standby avoids MIUI/ColorOS hiding standby notifications in Silent.
    val builder = Notification.Builder(app, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(app.getString(R.string.phone_control_pairing_title))
      .setContentText(app.getString(message))
      .setStyle(Notification.BigTextStyle().bigText(app.getString(message)))
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setShowWhen(false)
      .setOnlyAlertOnce(!shouldAlert)
      .setTimeoutAfter(if (!accepting && message != R.string.phone_control_pairing_working) 8_000L else NOTIFICATION_TIMEOUT_MS)
    if (!shouldAlert) {
      builder.setGroup(STANDBY_GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
    }
    if (contentIntent != null) builder.setContentIntent(contentIntent)
    if (accepting) {
      val dismiss = Intent(app, PairingCodeReceiver::class.java).setAction(DISMISS).setData(session)
      builder.setDeleteIntent(PendingIntent.getBroadcast(app, NOTIFICATION_ID, dismiss, PendingIntent.FLAG_IMMUTABLE))
      val intent = Intent(app, PairingCodeReceiver::class.java).setAction(REPLY).setData(session)
        .putExtra(PORT, pairingPort ?: 0)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      val pending = PendingIntent.getBroadcast(app, 0, intent, flags)
      val hint = app.getString(R.string.phone_control_pairing_reply)
      val action = Notification.Action.Builder(null, hint, pending)
        .addRemoteInput(RemoteInput.Builder(CODE).setLabel(hint).setAllowFreeFormInput(true).build())
        .setAllowGeneratedReplies(false)
      if (Build.VERSION.SDK_INT >= 28) action.setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY)
      if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(true)
      builder.addAction(action.build())
    }
    manager.notify(NOTIFICATION_ID, builder.build())
    if (shouldAlert) alerts++
    return true
  }

  companion object {
    var active: PhoneControlPairingNotifier? = null
      private set

    internal fun normalizePairingCode(raw: String?): String? {
      if (raw.isNullOrBlank()) return null
      val digits = buildString(raw.length) {
        for (ch in raw) {
          when {
            ch in '0'..'9' -> append(ch)
            ch in '\uFF10'..'\uFF19' -> append(('0'.code + (ch.code - '\uFF10'.code)).toChar())
            ch.isWhitespace() || ch == '-' || ch == '\u2010' || ch == '\u2013' || ch == '\u2014' -> Unit
            else -> return null
          }
        }
      }
      return digits.takeIf { it.length == 6 }
    }

    private fun ensurePairingChannel(app: Context, manager: NotificationManager) {
      val channelName = app.getString(R.string.phone_control_pairing_channel)
      val channel = NotificationChannel(CHANNEL_ID, channelName, NotificationManager.IMPORTANCE_HIGH).apply {
        enableVibration(true)
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        setSound(sound, attrs)
      }
      manager.createNotificationChannel(channel)
    }

    fun handleColdReply(context: Context, intent: Intent): Job? {
      if (intent.action != REPLY) return null
      val app = context.applicationContext
      if (app.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) {
        notifyExpiredReply(app, intent)
        return null
      }
      val rawInput = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CODE)?.toString()
      val code = normalizePairingCode(rawInput)
      val postedPort = intent.getIntExtra(PORT, 0).takeIf { it in 1..65535 }
      if (code != null) {
        // Immediately replace the inline reply notification so Android stops the RemoteInput spinner.
        postWorkingNotification(app)
        // Recover seamlessly even if the RN Activity was evicted while user was in Settings.
        val bridge = PhoneControlBridgeHost.getOrCreate(app)
        val observed = postedPort?.let { p -> LocalAdbPortProbe.localHosts(app).map { AdbEndpoint(it, p) } }.orEmpty()
        return PhoneControlBridgeHost.scope.launch {
          val result = runCatching {
            bridge.pairAndConnect(
              code = code,
              requestedPairingPort = null,
              requestedConnectPort = null,
              resetPairing = false,
              observedPairingEndpoints = observed,
              method = "manual_code",
            )
          }.getOrDefault(emptyMap())
          if (result["connected"] == true) {
            postTerminalNotification(app, if (bridge.supportsVirtualDisplay) R.string.phone_control_pairing_success else R.string.phone_control_pairing_connected)
            PhoneControlAccessibilityService.instance?.returnToCherry()
          } else {
            notifyExpiredReply(app, intent)
          }
        }
      }
      notifyExpiredReply(app, intent)
      return null
    }

    private fun postWorkingNotification(app: Context) {
      val manager = app.getSystemService(NotificationManager::class.java)
      runCatching {
        ensurePairingChannel(app, manager)
        val text = app.getString(R.string.phone_control_pairing_working)
        val builder = Notification.Builder(app, CHANNEL_ID)
          .setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(app.getString(R.string.phone_control_pairing_title))
          .setContentText(text)
          .setOngoing(true)
          .setOnlyAlertOnce(true)
          .setGroup(STANDBY_GROUP)
          .setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
          .setVisibility(Notification.VISIBILITY_SECRET)
        manager.notify(NOTIFICATION_ID, builder.build())
      }
    }

    private fun postTerminalNotification(app: Context, messageRes: Int) {
      val manager = app.getSystemService(NotificationManager::class.java)
      runCatching {
        ensurePairingChannel(app, manager)
        val text = app.getString(messageRes)
        val builder = Notification.Builder(app, CHANNEL_ID)
          .setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(app.getString(R.string.phone_control_pairing_title))
          .setContentText(text)
          .setAutoCancel(true)
          .setOnlyAlertOnce(true)
          .setGroup(STANDBY_GROUP)
          .setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
          .setTimeoutAfter(8_000L)
        PhoneControlModule.pairingRetryIntent(app)?.let { launch ->
          builder.setContentIntent(
            PendingIntent.getActivity(app, NOTIFICATION_ID, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
          )
        }
        manager.notify(NOTIFICATION_ID, builder.build())
      }
    }

    fun notifyExpiredReply(context: Context, intent: Intent) {
      if (intent.action != REPLY) return
      val launch = PhoneControlModule.pairingRetryIntent(context) ?: return
      val manager = context.getSystemService(NotificationManager::class.java)
      val retry = PendingIntent.getActivity(
        context, NOTIFICATION_ID, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val message = context.getString(R.string.phone_control_pairing_retry)
      try {
        ensurePairingChannel(context.applicationContext, manager)
        val notification = Notification.Builder(context, CHANNEL_ID)
          .setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(context.getString(R.string.phone_control_pairing_title))
          .setContentText(message)
          .setStyle(Notification.BigTextStyle().bigText(message))
          .setContentIntent(retry)
          .setAutoCancel(true)
          .setVisibility(Notification.VISIBILITY_SECRET)
          .build()
        manager.notify(NOTIFICATION_ID, notification)
      } catch (_: SecurityException) {
        // Notification permission may have been revoked since the original reply action.
      }
    }

    private const val TAG = "CherryPhonePairing"
    private const val CHANNEL_ID = "phone_control_pairing_code_v2"
    private const val STANDBY_GROUP = "cherry_phone_pairing_standby"
    internal const val NOTIFICATION_ID = 0x504302
    private const val MAX_ALERTS = 3
    private const val AUTO_READ_GRACE_MS = 5_000L
    private const val AUTO_READ_SETTLE_MS = 300L
    private const val RETURN_TO_APP_SETTLE_MS = 450L
    private const val NOTIFICATION_TIMEOUT_MS = 300_000L
    private const val DISMISS = "expo.modules.phonecontrol.PAIRING_DISMISSED"
    private const val REPLY = "expo.modules.phonecontrol.PAIRING_REPLY"
    private const val PORT = "pairingPort"
    private const val CODE = "pairingCode"
  }
}
