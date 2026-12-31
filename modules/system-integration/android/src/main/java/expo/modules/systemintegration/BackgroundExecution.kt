package expo.modules.systemintegration

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import java.util.concurrent.ConcurrentHashMap

/** Shares numeric notification identities with the foreground execution service. */
internal object BackgroundExecution {
  private const val OWNER = "cherry-background-activity"
  private const val RUNNING_CHANNEL = "RN_BACKGROUND_ACTIONS_CHANNEL"
  private const val ATTENTION_CHANNEL = "generation-updates"
  /**
   * DESIGN.md notification brand red. Android draws the small-icon mask black on light
   * accents (luminance > 0.179), so `brand` #FF5757 is darkened to keep the mark white.
   */
  private const val BRAND_COLOR = 0xFFC74444.toInt()
  private val terminalAttentionIds = ConcurrentHashMap.newKeySet<Int>()

  internal fun activeNotificationsOrEmpty(manager: NotificationManager): Array<out StatusBarNotification> =
    try {
      manager.activeNotifications.orEmpty()
    } catch (_: RuntimeException) {
      emptyArray<StatusBarNotification>()
    }

  @Synchronized
  fun notificationId(context: Context, key: String): Int {
    val store = context.getSharedPreferences("background-task-notifications", Context.MODE_PRIVATE)
    if (store.contains(key)) return store.getInt(key, 0)
    val id = store.getInt("next-id", 100000)
    check(id < Int.MAX_VALUE) { "Notification identities exhausted" }
    check(store.edit().putInt(key, id).putInt("next-id", id + 1).commit())
    return id
  }

  fun settings(context: Context): Map<String, Any?> {
    val power = context.getSystemService(PowerManager::class.java)
    return mapOf(
      "batteryOptimizationExempt" to power.isIgnoringBatteryOptimizations(context.packageName),
      "lowPowerMode" to power.isPowerSaveMode,
      "liveActivitiesEnabled" to null,
      "manufacturer" to Build.MANUFACTURER
    )
  }

  fun openSettings(context: Context) {
    val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { context.startActivity(intent) }
    catch (_: Exception) {
      context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  fun show(context: Context, id: Int, title: String, body: String, url: String?, ongoing: Boolean, alert: Boolean, channelName: String, options: Map<String, Any?>?) {
    @Suppress("UNCHECKED_CAST")
    val actions = options?.get("actions") as? Map<String, Any?>
    val manager = context.getSystemService(NotificationManager::class.java)
    val preserveAttentionRequested = options?.get("preserveAttention") == true
    val hasActiveAttention = terminalAttentionIds.contains(id) || activeNotificationsOrEmpty(manager).any {
      it.id == id && it.notification.channelId == ATTENTION_CHANNEL && it.notification.extras?.getBoolean("terminal") == true
    }
    val preserveAttention = !alert && !ongoing && preserveAttentionRequested && hasActiveAttention
    val silentAttentionChannel = options?.get("silentAttentionChannel") as? String
    val channelId = if (alert || silentAttentionChannel != null || preserveAttention) ATTENTION_CHANNEL else RUNNING_CHANNEL
    if (!preserveAttention) {
      manager.createNotificationChannel(NotificationChannel(channelId, silentAttentionChannel ?: channelName,
        if (channelId == ATTENTION_CHANNEL) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_LOW))
    }
    val intent = if (url != null) Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName)
      else context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val contentIntent = PendingIntent.getActivity(context, id, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val extras = Bundle().apply {
      putString("owner", OWNER)
      putBoolean("terminal", !ongoing)
      if (ongoing && actions != null) putString("actionToken", actions["token"] as? String)
      if (Build.VERSION.SDK_INT >= 36) {
        // Android 16 QPR1's promotion request also works on compatible OEM surfaces.
        // API 36's initial SDK lacks the builder APIs; use the documented extras.
        val promoted = ongoing && actions?.get("promoted") != false
        putBoolean("android.requestPromotedOngoing", promoted)
        if (promoted) putString("android.shortCriticalText", body.substringBefore('\n'))
      }
    }
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    val content = if (ongoing && actions != null && actions["promoted"] != false) listOf(body.substringBefore('\n'), actions["prompt"] as? String).filterNotNull().joinToString("\n") else body
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(icon).setColor(BRAND_COLOR).setContentTitle(title)
      .setContentIntent(contentIntent).setOngoing(ongoing).setAutoCancel(!ongoing)
      .setSilent(!alert).setOnlyAlertOnce(!alert)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).addExtras(extras)
    // Notices stay a flat list; the header line marks each notice's device or connection state.
    (options?.get("subText") as? String)?.let { builder.setSubText(it) }
    if (content.isNotEmpty()) builder.setContentText(content).setStyle(NotificationCompat.BigTextStyle().bigText(content))
    // A connection is a standing state, so its post time carries no information.
    if (options?.get("connection") == true) builder.setShowWhen(false)
    var replyAction: NotificationCompat.Action? = null
    if (ongoing && actions != null) {
      val token = actions["token"] as? String ?: ""
      @Suppress("UNCHECKED_CAST")
      val buttons = actions["buttons"] as? List<Map<String, String>> ?: emptyList()
      for (button in buttons.take(2)) {
        builder.addAction(NotificationCompat.Action.Builder(0, button["label"], actionIntent(context, id, token, button["id"] ?: "", false))
          .setAuthenticationRequired(true).build())
      }
      @Suppress("UNCHECKED_CAST")
      val reply = actions["reply"] as? Map<String, Any?>
      if (reply != null) {
        val input = RemoteInput.Builder("reply").setLabel(reply["placeholder"] as? String)
          .setChoices((reply["choices"] as? List<*>)?.filterIsInstance<String>()?.toTypedArray()).build()
        replyAction = NotificationCompat.Action.Builder(0, reply["label"] as? String, actionIntent(context, id, token, "reply", true))
          .addRemoteInput(input).setAllowGeneratedReplies(false).setAuthenticationRequired(true).build()
        if (Build.VERSION.SDK_INT < 36) builder.addAction(replyAction)
      }
    }
    manager.notify(id, builder.build())
    if (!ongoing && channelId == ATTENTION_CHANNEL) terminalAttentionIds.add(id)
    else terminalAttentionIds.remove(id)
    // Android 16 CDD 3.8.3.1/H-0-5 hides RemoteInput on promoted Live Updates.
    // Keep the status chip and offer text entry in a separate ordinary notice.
    if (Build.VERSION.SDK_INT >= 36 && replyAction != null) {
      val replyExtras = Bundle(extras).apply {
        putBoolean("android.requestPromotedOngoing", false)
        remove("android.shortCriticalText")
      }
      manager.notify(notificationId(context, replyKey(id)), builder.clearActions()
        .addAction(replyAction).setOngoing(false).setAutoCancel(false)
        .setSilent(true).setOnlyAlertOnce(true).addExtras(replyExtras).build())
    } else dismissReply(context, id)
  }

  private fun replyKey(id: Int) = "$OWNER:reply:$id"

  private fun dismissReply(context: Context, id: Int) {
    val store = context.getSharedPreferences("background-task-notifications", Context.MODE_PRIVATE)
    val key = replyKey(id)
    if (store.contains(key)) cancelNotification(context, store.getInt(key, 0))
  }

  private fun cancelNotification(context: Context, id: Int) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val current = activeNotificationsOrEmpty(manager).firstOrNull { it.id == id }?.notification
    val currentExtras = current?.extras
    if (current != null && currentExtras != null && current.actions?.any { !it.remoteInputs.isNullOrEmpty() } == true) {
      // A direct reply can extend notification lifetime past cancel(). Updating
      // the same identity acknowledges it and removes obsolete reply controls.
      try {
        val retired = Notification.Builder.recoverBuilder(context, current)
          .setActions().setRemoteInputHistory(null).setOnlyAlertOnce(true)
          .setExtras(Bundle(currentExtras).apply {
            remove("actionToken")
            putBoolean("terminal", true)
          }).build()
        manager.notify(id, retired)
      } catch (_: RuntimeException) {
        // Proceed to cancel() below if rebuilding or re-posting fails.
      }
    }
    manager.cancel(id)
    terminalAttentionIds.remove(id)
  }

  private fun actionIntent(context: Context, id: Int, token: String, actionId: String, mutable: Boolean): PendingIntent {
    val intent = Intent(context, BackgroundTaskActionReceiver::class.java)
      .setData(Uri.Builder().scheme("cherry-background-action").authority(context.packageName).appendPath(token).appendPath(actionId).build())
      .putExtra("notificationId", id).putExtra("token", token).putExtra("actionId", actionId)
    return PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or
      if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE)
  }

  fun dismiss(context: Context, id: Int) {
    dismissReply(context, id)
    cancelNotification(context, id)
  }

  fun dismissCompleted(context: Context, key: String) {
    val store = context.getSharedPreferences("background-task-notifications", Context.MODE_PRIVATE)
    if (!store.contains(key)) return
    val id = store.getInt(key, 0)
    val manager = context.getSystemService(NotificationManager::class.java)
    if (activeNotificationsOrEmpty(manager).any { it.id == id && it.notification.extras?.getBoolean("terminal") == true }) {
      manager.cancel(id)
      terminalAttentionIds.remove(id)
    }
  }

  fun clearOrphans(context: Context, includeCompleted: Boolean = false) {
    val manager = context.getSystemService(NotificationManager::class.java)
    for (entry in activeNotificationsOrEmpty(manager)) {
      val extras = entry.notification.extras
      if (extras?.getString("owner") == OWNER &&
          (includeCompleted || !extras.getBoolean("terminal"))) {
        try {
          cancelNotification(context, entry.id)
        } catch (_: RuntimeException) {
          // Continue clearing other task notifications if one cancellation fails.
        }
      }
    }
  }
}
