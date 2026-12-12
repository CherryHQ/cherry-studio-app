package expo.modules.phonecontrol

import android.content.Context

internal class XiaomiSetupIntents(context: Context) {
  private val setup = AndroidOemSetup(context)

  fun openAccessibility(): Boolean = setup.openAccessibility()
  fun openOverlay(): Boolean = setup.openOverlay()
  fun openWirelessDebugging(): Boolean = setup.openWirelessDebugging()
  fun openAutostart(): Boolean = setup.openXiaomiAutostart()
  fun openSecurity(): Boolean = setup.openXiaomiSecurity()

  companion object {
    fun isXiaomi(): Boolean = AndroidOemSetup.detectOemFamily() == "xiaomi"
  }
}
