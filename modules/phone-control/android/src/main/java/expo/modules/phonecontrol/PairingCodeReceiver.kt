package expo.modules.phonecontrol

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class PairingCodeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val pending = goAsync()
    CoroutineScope(Dispatchers.Main.immediate).launch {
      try {
        val session = PhoneControlPairingNotifier.active
        if (session == null) {
          // The previous app process died. A notification cannot recreate its pairing authority.
          context.getSystemService(NotificationManager::class.java).apply {
            cancel(PhoneControlPairingNotifier.QUIET_ID)
            cancel(PhoneControlPairingNotifier.READY_ID)
          }
        } else {
          val job = session.submit(intent)
          // The session owns the IO job. Release the broadcast before its execution deadline.
          withTimeoutOrNull(7_000) { job?.join() }
        }
      } finally {
        pending.finish()
      }
    }
  }
}
