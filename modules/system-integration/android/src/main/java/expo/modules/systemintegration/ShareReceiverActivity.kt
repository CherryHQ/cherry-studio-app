package expo.modules.systemintegration

import android.app.Activity
import android.app.AlertDialog
import android.content.DialogInterface
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class ShareReceiverActivity : Activity() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private var dialog: AlertDialog? = null
  @Volatile private var isStagingCancelled = false
  @Volatile private var transferred = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (savedInstanceState != null || intent.action !in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) {
      finish()
      return
    }
    // The first extra read unparcels the sender's whole bundle; an unknown Parcelable in it
    // throws (BadParcelableException) and must not crash this exported activity.
    val (text, uris) = try {
      val sharedText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        ?: intent.clipData?.let { clip -> (0 until clip.itemCount).mapNotNull { index ->
          val item = clip.getItemAt(index)
          item.text?.toString() ?: item.uri?.takeIf { it.scheme in listOf("http", "https") }?.toString()
        }.joinToString("\n\n") }.orEmpty()
      sharedText to receiveUris(intent)
    } catch (_: Exception) {
      showFailure()
      return
    }
    stage(text, uris)
  }

  @Suppress("DEPRECATION")
  private fun receiveUris(intent: Intent): List<Uri> {
    val streams = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
    } else listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    if (streams.isNotEmpty()) return streams.distinct()
    val clip = intent.clipData ?: return emptyList()
    return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri?.takeIf { uri -> uri.scheme == "content" } }.distinct()
  }

  private fun stage(text: String, uris: List<Uri>) {
    lateinit var preparing: AlertDialog
    val cancelStaging = {
      isStagingCancelled = true
      preparing.dismiss()
      if (!isFinishing) finish()
    }
    preparing = AlertDialog.Builder(this).setMessage(R.string.cherry_share_preparing)
      .setNegativeButton(R.string.cherry_share_close, null)
      .setOnCancelListener { cancelStaging() }.show()
    dialog = preparing
    preparing.getButton(DialogInterface.BUTTON_NEGATIVE).setOnClickListener {
      cancelStaging()
    }
    val context = applicationContext
    scope.launch {
      try {
        withContext(Dispatchers.IO) {
          val id = SystemEntryStore.stageShare(context, text, uris) { isStagingCancelled || !isActive }
          try {
            withContext(Dispatchers.Main) transfer@{
              // Android can dismiss the dialog before delivering its cancellation callback.
              if (!preparing.isShowing || isFinishing) return@transfer
              val launch = packageManager.getLaunchIntentForPackage(packageName)
                ?: throw IllegalStateException("Application entry is unavailable")
              startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
              transferred = true
              try {
                setIntent(Intent())
                SystemEntryStore.publishShare(id)
              } finally {
                finish()
              }
            }
          } finally {
            if (!transferred) SystemEntryStore.complete(context, id)
          }
        }
      } catch (_: Exception) {
        if (!isActive || transferred || isFinishing) return@launch
        if (preparing.isShowing) {
          showFailure()
          return@launch
        }
      }
      if (!transferred && !isFinishing) finish()
    }
  }

  private fun showFailure() {
    dialog?.dismiss()
    dialog = AlertDialog.Builder(this).setMessage(R.string.cherry_share_failed)
      .setPositiveButton(R.string.cherry_share_close) { _, _ -> finish() }
      .setOnCancelListener { finish() }.show()
  }

  override fun onSaveInstanceState(outState: Bundle) { outState.putBoolean("closed", true) }

  override fun onDestroy() {
    scope.cancel()
    dialog?.dismiss()
    dialog = null
    setIntent(Intent())
    super.onDestroy()
  }
}
