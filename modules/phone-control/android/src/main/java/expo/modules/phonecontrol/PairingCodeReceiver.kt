package expo.modules.phonecontrol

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
        withTimeoutOrNull(8_000) {
          val session = PhoneControlPairingNotifier.active
          if (session == null) {
            PhoneControlPairingNotifier.notifyExpiredReply(context, intent)
          } else {
            // The session owns pairing IO. Timeout only ends the broadcast's wait.
            session.submit(intent)?.join()
          }
        }
      } finally {
        pending.finish()
      }
    }
  }
}
