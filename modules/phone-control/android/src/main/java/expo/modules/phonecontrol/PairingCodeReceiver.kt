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
        withTimeoutOrNull(8_500) {
          val session = PhoneControlPairingNotifier.active
          if (session == null) {
            PhoneControlPairingNotifier.handleColdReply(context, intent)?.join()
          } else {
            session.submit(intent)?.join()
          }
        }
      } finally {
        pending.finish()
      }
    }
  }
}
