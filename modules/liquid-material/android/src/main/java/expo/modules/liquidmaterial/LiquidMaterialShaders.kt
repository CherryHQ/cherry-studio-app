package expo.modules.liquidmaterial

import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi

/**
 * AGSL runtime shaders and RenderEffect helpers for Android GPU optical materials.
 *
 * Uses a single process-wide circuit breaker ([broken]): if an OEM GPU driver rejects AGSL
 * compilation, the module permanently degrades to non-shader RenderEffect / gradient paths
 * instead of retrying compilation every frame.
 */
internal object LiquidMaterialShaders {
  private const val TAG = "LiquidMaterialShaders"

  @Volatile
  var broken: Boolean = false
    private set

  val isAgslSupported: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !broken

  val isRenderEffectSupported: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

  /**
   * Smoothstep directional alpha mask + delicate optical tint blend for progressive edge blur.
   *
   * Chained directly after `RenderEffect.createBlurEffect(...)` so progressive fading runs on
   * Android's RenderThread GPU with zero `MaskedView` and zero `saveLayer` offscreen copies.
   */
  private const val EDGE_ALPHA_MASK_AGSL = """
    uniform shader content;
    uniform float2 size;
    uniform float padTop;
    uniform float isTop;
    uniform float holdRatio;
    uniform float fadeEndRatio;
    layout(color) uniform half4 tintColor;
    uniform float tintWeight;

    half4 main(float2 coord) {
      float h = max(size.y, 1.0);
      float localY = coord.y - padTop;
      float t = isTop > 0.5 ? (localY / h) : ((h - localY) / h);
      if (t < 0.0 || t >= fadeEndRatio) {
        return half4(0.0);
      }
      float endR = max(holdRatio + 0.01, fadeEndRatio);
      float mask = 1.0 - smoothstep(holdRatio, endR, t);
      if (mask <= 0.001) {
        return half4(0.0);
      }
      half4 blurred = content.eval(coord);
      // Soft edge-weighted tint so scrolled content glows through frosted glass instead of
      // being hidden behind opaque paint.
      half w = half(tintWeight) * half(mask);
      half3 rgb = mix(blurred.rgb, tintColor.rgb * blurred.a, w);
      return half4(rgb, blurred.a) * half(mask);
    }
  """

  /**
   * Calibrated rounded-rectangle optical glass shader inspired by Liquid Glass SDF refraction,
   * bevel catch-lights, rim environment reflection, and interactive touch light response — tuned
   * for crisp monochrome readability and single-pass RenderThread execution.
   */
  private const val LIQUID_GLASS_SURFACE_AGSL = """
    uniform shader content;
    uniform float2 size;
    uniform float2 offset;
    uniform float cornerRadius;
    uniform float refractionHeight;
    uniform float refractionBand;
    uniform float refractionAmount;
    uniform float dispersion;
    uniform float frostWeight;
    uniform float bevelStrength;
    uniform float pressIntensity;
    uniform float2 lightOffset;
    layout(color) uniform half4 tintColor;
    uniform float tintAlpha;
    layout(color) uniform half4 specularColor;
    uniform float specularAlpha;

    float sdRoundedRect(float2 p, float2 halfSize, float r) {
      float2 q = abs(p) - (halfSize - float2(r));
      return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    }

    float2 gradSdRoundedRect(float2 p, float2 halfSize, float r) {
      float2 q = abs(p) - (halfSize - float2(r));
      if (q.x >= 0.0 || q.y >= 0.0) {
        return sign(p) * normalize(max(q, 0.0) + float2(0.0001));
      }
      float gx = step(q.y, q.x);
      return sign(p) * float2(gx, 1.0 - gx);
    }

    float domeProfile(float x) {
      float cx = clamp(x, 0.0, 1.0);
      return 1.0 - sqrt(max(0.0, 1.0 - cx * cx));
    }

    half4 main(float2 coord) {
      float2 localCoord = coord - offset;
      float2 halfSize = max(size * 0.5, float2(1.0));
      float r = clamp(cornerRadius, 0.0, min(halfSize.x, halfSize.y));
      float2 centered = localCoord - halfSize;
      float sd = sdRoundedRect(centered, halfSize, r);

      // 1px anti-aliased rounded mask so edges stay razor crisp without clip-path aliasing.
      float coverage = clamp(0.5 - sd, 0.0, 1.0);
      if (coverage <= 0.001) {
        return half4(0.0);
      }

      float2 sampleCoord = coord;
      float rimFactor = 0.0;
      float2 grad = float2(0.0);
      float effectiveBand = max(refractionBand, refractionHeight);
      float activePress = clamp(pressIntensity, 0.0, 1.0);

      if (effectiveBand > 0.5 && -sd < effectiveBand) {
        float clampedSd = min(sd, 0.0);
        float rimT = 1.0 - (-clampedSd / effectiveBand);
        rimFactor = domeProfile(rimT);
        grad = normalize(
          gradSdRoundedRect(centered, halfSize, min(r * 1.35, min(halfSize.x, halfSize.y))) +
            0.15 * normalize(centered + float2(0.0001))
        );
        float pressBoost = 1.0 + activePress * 0.28;
        sampleCoord = coord + (rimFactor * refractionAmount * pressBoost) * grad;
      }

      half4 baseColor;
      if (dispersion > 0.001 && rimFactor > 0.01) {
        float2 disp = grad * (rimFactor * refractionAmount * dispersion * (1.0 + activePress * 0.2));
        half rCh = content.eval(sampleCoord + disp).r;
        half gCh = content.eval(sampleCoord).g;
        half bCh = content.eval(sampleCoord - disp).b;
        half aCh = content.eval(sampleCoord).a;
        baseColor = half4(rCh, gCh, bCh, aCh);
      } else {
        baseColor = content.eval(sampleCoord);
      }

      // Premultiplied backdrop composited over tintColor so transparent backdrop regions
      // never blend black (0, 0, 0) into light glass surfaces.
      half3 backdropRgb = baseColor.rgb + tintColor.rgb * (half(1.0) - baseColor.a);

      // Subtle rim environment reflection when glass is clear or lightly frosted.
      half clearWeight = half(clamp(1.0 - frostWeight, 0.0, 1.0));
      if (clearWeight > 0.05 && rimFactor > 0.02) {
        float2 nRef = length(grad) > 0.001 ? grad : normalize(centered + float2(0.0001));
        half4 envSample = content.eval(coord + nRef * (effectiveBand * 0.55));
        half3 envRgb = envSample.rgb + tintColor.rgb * (half(1.0) - envSample.a);
        half envMix = half(rimFactor * 0.22) * clearWeight;
        backdropRgb = mix(backdropRgb, envRgb, envMix);
      }

      // Blend delicate semantic tint over refracted backdrop.
      half effectiveTint = half(tintAlpha * (1.0 - activePress * 0.14));
      half3 rgb = mix(backdropRgb, tintColor.rgb, effectiveTint);

      // Dual-sided directional glass bevel catch-light shifted smoothly by interactive touch light.
      float rimStroke = smoothstep(-2.4, -0.35, sd) * coverage;
      float innerBevel = smoothstep(-max(effectiveBand * 0.45, 2.5), -1.0, sd) * (1.0 - rimStroke);
      if ((rimStroke > 0.001 || innerBevel > 0.001) && specularAlpha > 0.001) {
        float2 n = length(grad) > 0.001 ? grad : normalize(centered + float2(0.0001));
        float2 lightDir = normalize(float2(-0.62 + lightOffset.x * 0.45, -0.78 + lightOffset.y * 0.35));
        float lightDot = dot(n, lightDir);
        float primaryHighlight = pow(max(0.0, lightDot), 1.6) * 0.88;
        float echoHighlight = pow(max(0.0, -lightDot), 2.2) * 0.34;
        float bevelBoost = max(0.0, bevelStrength) * (1.0 + activePress * 0.42);
        float rimGlow = rimStroke * (primaryHighlight + echoHighlight) * bevelBoost;
        float innerGlow = innerBevel * max(0.0, lightDot) * 0.14 * bevelBoost;
        rgb = mix(rgb, specularColor.rgb, half(clamp((rimGlow + innerGlow) * specularAlpha, 0.0, 0.95)));
      }

      return half4(rgb, 1.0) * half(coverage);
    }
  """

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  fun createEdgeMaskShader(): RuntimeShader? {
    if (broken) return null
    return try {
      RuntimeShader(EDGE_ALPHA_MASK_AGSL)
    } catch (t: Throwable) {
      broken = true
      Log.w(TAG, "Disabling AGSL edge blur shader after compile failure", t)
      null
    }
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  fun createGlassSurfaceShader(): RuntimeShader? {
    if (broken) return null
    return try {
      RuntimeShader(LIQUID_GLASS_SURFACE_AGSL)
    } catch (t: Throwable) {
      broken = true
      Log.w(TAG, "Disabling AGSL glass surface shader after compile failure", t)
      null
    }
  }

  @RequiresApi(Build.VERSION_CODES.S)
  fun createVibrancyEffect(saturation: Float, input: RenderEffect? = null): RenderEffect {
    val cm = ColorMatrix().apply { setSaturation(saturation) }
    val filter = ColorMatrixColorFilter(cm)
    return if (input != null) {
      RenderEffect.createColorFilterEffect(filter, input)
    } else {
      RenderEffect.createColorFilterEffect(filter)
    }
  }

  fun opaqueColorInt(colorInt: Int): Int {
    return (colorInt and 0x00FFFFFF) or 0xFF000000.toInt()
  }
}
