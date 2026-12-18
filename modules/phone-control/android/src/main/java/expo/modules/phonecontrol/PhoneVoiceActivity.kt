package expo.modules.phonecontrol

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognizerIntent

/** A single, user-initiated system voice prompt in its own task. Never record in the background. */
internal class PhoneVoiceActivity : Activity() {
  companion object {
    private const val REQUEST = 1
    private var sequence = 0L
    private var pending: ((String) -> Unit)? = null

    fun listen(context: Context, deliver: (String) -> Unit) {
      if (pending != null) return
      pending = deliver
      val token = ++sequence
      runCatching {
        context.startActivity(Intent(context, PhoneVoiceActivity::class.java)
          .putExtra("requestId", token)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK))
      }.onFailure {
        cancel()
        deliver("")
      }
    }

    fun cancel() {
      pending = null
    }
  }

  private fun isCurrent() = intent.getLongExtra("requestId", -1) == sequence && pending != null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (!isCurrent()) return finishAndRemoveTask()
    if (savedInstanceState != null) return
    runCatching {
      val prompt = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      // Only dispatch to a system recognizer. A third-party intent handler cannot supply commands.
      val handler = packageManager.queryIntentActivities(prompt, PackageManager.MATCH_SYSTEM_ONLY)
        .firstOrNull { it.activityInfo.exported }?.activityInfo
        ?: return finishPrompt("")
      prompt.setClassName(handler.packageName, handler.name)
      startActivityForResult(prompt, REQUEST)
    }.onFailure { finishPrompt("") }
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != REQUEST) return
    val text = if (resultCode == RESULT_OK) {
      data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim().orEmpty()
    } else null
    finishPrompt(text)
  }

  private fun finishPrompt(text: String?) {
    finishAndRemoveTask()
    // Let the previous app regain focus before the first accessibility observation.
    Handler(Looper.getMainLooper()).postDelayed({
      if (isCurrent()) {
        val deliver = pending
        cancel()
        if (text != null) deliver?.invoke(text)
      }
    }, 300)
  }

  override fun onDestroy() {
    if (!isFinishing && !isChangingConfigurations && isCurrent()) cancel()
    super.onDestroy()
  }
}
