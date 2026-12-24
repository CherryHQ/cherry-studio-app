package expo.modules.systemintegration

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** Probes Android vibrator hardware primitives to distinguish crisp linear actuators from rotor motors. */
internal object HapticsCapability {
  @Volatile
  private var cachedTier: String? = null

  fun detect(context: Context): String {
    cachedTier?.let { return it }
    val resolved = probe(context)
    cachedTier = resolved
    return resolved
  }

  private fun probe(context: Context): String {
    val vibrator = resolveVibrator(context) ?: return "none"
    return try {
      if (!vibrator.hasVibrator()) {
        "none"
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val supportsLinear = vibrator.areAllPrimitivesSupported(
          VibrationEffect.Composition.PRIMITIVE_CLICK,
          VibrationEffect.Composition.PRIMITIVE_TICK,
          VibrationEffect.Composition.PRIMITIVE_LOW_TICK,
        )
        if (supportsLinear) "linear" else "rotor"
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val supportsLinear = vibrator.areAllPrimitivesSupported(
          VibrationEffect.Composition.PRIMITIVE_CLICK,
          VibrationEffect.Composition.PRIMITIVE_TICK,
        )
        if (supportsLinear) "linear" else "rotor"
      } else {
        "rotor"
      }
    } catch (_: RuntimeException) {
      "rotor"
    }
  }

  private fun resolveVibrator(context: Context): Vibrator? =
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
    } catch (_: RuntimeException) {
      null
    }
}
