package expo.modules.liquidmaterial

import android.graphics.Color
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LiquidMaterialModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LiquidMaterial")

    Constants {
      mapOf(
        "supportsNativeScrollEdgeEffects" to false,
        "supportsAndroidGpuMaterial" to LiquidMaterialShaders.isRenderEffectSupported,
        "supportsAndroidAgsl" to LiquidMaterialShaders.isAgslSupported,
      )
    }

    Function("requestBackdropRescan") { _: String ->
      // No-op on Android: LiquidBackdropHostView records its subtree directly on draw.
    }

    View(LiquidBackdropHostView::class) {
      Name("LiquidBackdropHostView")

      Prop("backdropId") { view: LiquidBackdropHostView, value: String? ->
        view.backdropId = value
      }
      Prop("enabled") { view: LiquidBackdropHostView, value: Boolean? ->
        view.hostEnabled = value ?: true
      }
    }

    View(LiquidEdgeBlurView::class) {
      Name("LiquidEdgeBlurView")

      Prop("backdropId") { view: LiquidEdgeBlurView, value: String? ->
        view.backdropId = value
      }
      Prop("edge") { view: LiquidEdgeBlurView, value: String? ->
        view.edge = value ?: "top"
      }
      Prop("blurRadius") { view: LiquidEdgeBlurView, value: Float? ->
        view.blurRadiusDp = value ?: 24f
      }
      Prop("solidFraction") { view: LiquidEdgeBlurView, value: Float? ->
        view.solidFraction = value ?: 0.48f
      }
      Prop("tintColor") { view: LiquidEdgeBlurView, value: Int? ->
        view.tintColor = value ?: Color.TRANSPARENT
      }
      Prop("tintOpacity") { view: LiquidEdgeBlurView, value: Float? ->
        view.tintOpacity = value ?: 0.32f
      }
      Prop("enabled") { view: LiquidEdgeBlurView, value: Boolean? ->
        view.effectEnabled = value ?: true
      }
    }

    View(LiquidGlassSurfaceView::class) {
      Name("LiquidGlassSurfaceView")

      Prop("backdropId") { view: LiquidGlassSurfaceView, value: String? ->
        view.backdropId = value
      }
      Prop("cornerRadius") { view: LiquidGlassSurfaceView, value: Float? ->
        view.cornerRadiusDp = value ?: 20f
      }
      Prop("blurRadius") { view: LiquidGlassSurfaceView, value: Float? ->
        view.blurRadiusDp = value ?: 14f
      }
      Prop("refractionStrength") { view: LiquidGlassSurfaceView, value: Float? ->
        view.refractionStrength = value ?: 0.35f
      }
      Prop("tintColor") { view: LiquidGlassSurfaceView, value: Int? ->
        view.tintColor = value ?: Color.TRANSPARENT
      }
      Prop("tintOpacity") { view: LiquidGlassSurfaceView, value: Float? ->
        view.tintOpacity = value ?: 0.24f
      }
      Prop("specularColor") { view: LiquidGlassSurfaceView, value: Int? ->
        view.specularColor = value ?: Color.WHITE
      }
      Prop("specularOpacity") { view: LiquidGlassSurfaceView, value: Float? ->
        view.specularOpacity = value ?: 0.36f
      }
      Prop("isDark") { view: LiquidGlassSurfaceView, value: Boolean? ->
        view.isDark = value ?: false
      }
      Prop("materialVariant") { view: LiquidGlassSurfaceView, value: String? ->
        view.materialVariant = value ?: "frosted"
      }
      Prop("interactive") { view: LiquidGlassSurfaceView, value: Boolean? ->
        view.interactive = value ?: false
      }
      Prop("enabled") { view: LiquidGlassSurfaceView, value: Boolean? ->
        view.effectEnabled = value ?: true
      }
    }
  }
}
