import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

export const GLASS_LENS_BLEED_X = 24;
export const GLASS_LENS_BLEED_Y = 20;
export const GLASS_LENS_DRAW_THRESHOLD = 0.002;

/**
 * Shared Skia SkSL Liquid Glass lens shader supporting:
 * - Rounded-rect & pill SDF shapes via `uCornerRadius` (clamped to capsule at `halfSize.y`).
 * - Analytical rounded-rect normal (single pass, zero finite-difference SDF loop).
 * - Optical dome magnification, edge refraction, optional RGB dispersion (single-tap fast path
 *   when `uDispersion <= 0`), top sheen, bottom meniscus, touch-localized rolling glow,
 *   directional specular bevel, and soft outer shadow.
 * - Immediate zero-alpha early exit when `uLensProgress <= GLASS_LENS_DRAW_THRESHOLD`.
 */
const GLASS_LENS_SKSL = `
uniform shader uSnapshot;
uniform float2 uCenter;
uniform float2 uHalfSize;
uniform float uCornerRadius;
uniform float uLensProgress;
uniform float3 uTouch;
uniform float uVelocity;
uniform float uMagnify;
uniform float uRefract;
uniform float uDispersion;
uniform float4 uBarBg;
uniform float4 uRestingFill;
uniform float4 uGlassTint;
uniform float4 uRimColor;
uniform float4 uShadowColor;
uniform float uIsDark;

float sdRoundedRect(float2 p, float2 halfSize, float r) {
  float cr = clamp(r, 0.0, min(halfSize.x, halfSize.y));
  float2 q = abs(p) - (halfSize - float2(cr));
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - cr;
}

float2 roundedRectNormal(float2 p, float2 halfSize, float r) {
  float cr = clamp(r, 0.0, min(halfSize.x, halfSize.y));
  float2 q = abs(p) - (halfSize - float2(cr));
  float2 s = float2(p.x >= 0.0 ? 1.0 : -1.0, p.y >= 0.0 ? 1.0 : -1.0);
  if (q.x >= 0.0 || q.y >= 0.0) {
    float2 m = max(q, 0.0);
    float len = length(m);
    if (len < 0.0001) {
      return float2(0.0, s.y);
    }
    return s * (m / len);
  }
  float gx = step(q.y, q.x);
  return s * float2(gx, 1.0 - gx);
}

half4 main(float2 pos) {
  float lp = clamp(uLensProgress, 0.0, 1.0);
  if (lp <= ${GLASS_LENS_DRAW_THRESHOLD}) {
    return half4(0.0);
  }

  float2 rel = pos - uCenter;
  float sd = sdRoundedRect(rel, uHalfSize, uCornerRadius);

  float sdShadow = sdRoundedRect(rel - float2(0.0, 3.6), uHalfSize, uCornerRadius);
  float shadowDist = max(sdShadow, 0.0);
  float shadowFalloff = exp(-shadowDist * 0.21) * (1.0 - smoothstep(0.0, 20.0, shadowDist));
  float shadowA = shadowFalloff * mix(0.14, 0.44, uIsDark) * lp;
  float4 shadowPremul = float4(uShadowColor.rgb * shadowA, shadowA);

  float insideMask = 1.0 - smoothstep(-0.75, 0.75, sd);
  if (insideMask <= 0.001) {
    return half4(clamp(shadowPremul, 0.0, 1.0));
  }

  float2 n = roundedRectNormal(rel, uHalfSize, uCornerRadius);
  float rimDist = max(0.0, -sd);
  float rimZone = max(min(uHalfSize.y * 0.58, 13.0), 1.0);
  float edgeT = clamp(1.0 - rimDist / rimZone, 0.0, 1.0);
  float edgeCurve = edgeT * edgeT;

  float3 restingOpaqueRgb = mix(uBarBg.rgb, uRestingFill.rgb, uRestingFill.a);
  float glassMix = smoothstep(0.0, 0.45, lp) * mix(0.62, 0.90, uIsDark);
  float3 glassBase = mix(restingOpaqueRgb, uGlassTint.rgb, glassMix);

  float normY = clamp(rel.y / max(uHalfSize.y, 1.0), -1.0, 1.0);
  float topSheen = (1.0 - smoothstep(-1.0, 0.35, normY)) * mix(0.32, 0.14, uIsDark) * lp;
  float bottomMeniscus = smoothstep(0.45, 1.0, normY) * mix(0.18, 0.08, uIsDark) * lp;
  glassBase = mix(glassBase, uRimColor.rgb, clamp(topSheen + bottomMeniscus, 0.0, 1.0));

  float2 domePos = uCenter + rel / (1.0 + uMagnify * lp);
  float2 uvBase = domePos - n * (uRefract * lp * edgeCurve);
  float disp = (uDispersion * edgeCurve + (uDispersion * 0.33) * edgeCurve * edgeCurve) * lp;

  half4 sG = uSnapshot.eval(uvBase);
  float3 capColor;
  if (disp > 0.001) {
    half4 sR = uSnapshot.eval(uvBase - n * disp * 0.85);
    half4 sB = uSnapshot.eval(uvBase + n * disp * 0.95);
    capColor = float3(
      float(sR.r) + glassBase.r * (1.0 - float(sR.a)),
      float(sG.g) + glassBase.g * (1.0 - float(sG.a)),
      float(sB.b) + glassBase.b * (1.0 - float(sB.a))
    );
  } else {
    capColor = float3(sG.rgb) + glassBase * (1.0 - float(sG.a));
  }

  float touchStrength = clamp(uTouch.z, 0.0, 1.0) * lp;
  if (touchStrength > 0.001) {
    float2 touchLocal = uTouch.xy * uHalfSize;
    float2 gd = (rel - touchLocal) / max(uHalfSize.y * 1.15, 1.0);
    float glow = exp(-dot(gd, gd)) * touchStrength;
    capColor = mix(capColor, uRimColor.rgb, clamp(glow * mix(0.18, 0.14, uIsDark), 0.0, 1.0));
  }

  float dirBiasX = clamp(-uVelocity * 0.65 + uTouch.x * 0.75 * touchStrength, -1.0, 1.0);
  float dirBiasY = clamp(-0.82 + uTouch.y * 0.45 * touchStrength, -1.0, 1.0);
  float2 lightDir = normalize(float2(dirBiasX, dirBiasY));
  float specAngle = 0.5 + 0.5 * dot(n, lightDir);

  float bevelOffset = (rimDist - 1.35) / 0.85;
  float bevelBand = exp(-(bevelOffset * bevelOffset));
  float bevelStrength = bevelBand * mix(0.30, 0.95, specAngle * specAngle) * lp;
  capColor = mix(capColor, uRimColor.rgb, clamp(bevelStrength * mix(0.68, 0.42, uIsDark), 0.0, 1.0));

  float contourOffset = rimDist / 0.65;
  float outerContour = exp(-(contourOffset * contourOffset));
  float3 contourRgb = mix(uShadowColor.rgb, uRimColor.rgb, mix(0.38, 0.72, specAngle));
  float contourMix = outerContour * mix(0.16, 0.28, uIsDark) * lp;
  capColor = mix(capColor, contourRgb, clamp(contourMix, 0.0, 1.0));

  float capA = insideMask;
  float4 capPremul = float4(capColor * capA, capA);
  float4 outColor = capPremul + shadowPremul * (1.0 - capA);
  return half4(clamp(outColor, 0.0, 1.0));
}
`;

let cachedEffect: SkRuntimeEffect | null | undefined;

/** Lazily compiles and caches the shared Skia SkSL Liquid Glass lens RuntimeEffect. */
export function getGlassLensEffect(): SkRuntimeEffect | null {
  if (cachedEffect !== undefined) {
    return cachedEffect;
  }
  try {
    cachedEffect = Skia.RuntimeEffect.Make(GLASS_LENS_SKSL) ?? null;
  } catch {
    cachedEffect = null;
  }
  return cachedEffect;
}
