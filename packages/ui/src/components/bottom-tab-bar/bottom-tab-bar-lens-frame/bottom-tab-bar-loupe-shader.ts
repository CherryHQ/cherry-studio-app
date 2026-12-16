import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

export const LOUPE_CANVAS_BLEED_X = 24;
export const LOUPE_CANVAS_BLEED_Y = 20;
export const LOUPE_DRAW_THRESHOLD = 0.002;

const BOTTOM_TAB_BAR_LOUPE_SKSL = `
uniform shader uIcons;
uniform float2 uCenter;
uniform float2 uHalfSize;
uniform float uLensProgress;
uniform float uVelocity;
uniform float4 uBarBg;
uniform float4 uRestingFill;
uniform float4 uGlassTint;
uniform float4 uRimColor;
uniform float4 uShadowColor;
uniform float uIsDark;

float sdCapsule(float2 p, float2 halfSize) {
  float r = halfSize.y;
  float straightHalfW = max(halfSize.x - r, 0.0);
  float2 q = float2(max(abs(p.x) - straightHalfW, 0.0), p.y);
  return length(q) - r;
}

float2 capsuleNormal(float2 p, float2 halfSize) {
  float r = halfSize.y;
  float straightHalfW = max(halfSize.x - r, 0.0);
  float cx = clamp(p.x, -straightHalfW, straightHalfW);
  float2 diff = float2(p.x - cx, p.y);
  float len = length(diff);
  if (len < 0.0001) {
    return float2(0.0, p.y >= 0.0 ? 1.0 : -1.0);
  }
  return diff / len;
}

half4 main(float2 pos) {
  float lp = clamp(uLensProgress, 0.0, 1.0);
  if (lp <= ${LOUPE_DRAW_THRESHOLD}) {
    return half4(0.0);
  }

  float2 rel = pos - uCenter;
  float sd = sdCapsule(rel, uHalfSize);

  float sdShadow = sdCapsule(rel - float2(0.0, 3.6), uHalfSize);
  float shadowDist = max(sdShadow, 0.0);
  float shadowFalloff = exp(-shadowDist * 0.21) * (1.0 - smoothstep(0.0, 20.0, shadowDist));
  float shadowA = shadowFalloff * mix(0.14, 0.44, uIsDark) * lp;
  float4 shadowPremul = float4(uShadowColor.rgb * shadowA, shadowA);

  float insideMask = 1.0 - smoothstep(-0.75, 0.75, sd);
  if (insideMask <= 0.001) {
    return half4(clamp(shadowPremul, 0.0, 1.0));
  }

  float2 n = capsuleNormal(rel, uHalfSize);
  float rimDist = max(0.0, -sd);
  float rimZone = max(min(uHalfSize.y * 0.58, 13.0), 1.0);
  float edgeT = clamp(1.0 - rimDist / rimZone, 0.0, 1.0);
  float edgeCurve = edgeT * edgeT;

  float3 restingOpaqueRgb = mix(uBarBg.rgb, uRestingFill.rgb, uRestingFill.a);
  float glassMix = smoothstep(0.0, 0.45, lp);
  float3 glassBase = mix(restingOpaqueRgb, uGlassTint.rgb, glassMix);

  float normY = clamp(rel.y / max(uHalfSize.y, 1.0), -1.0, 1.0);
  float topSheen = (1.0 - smoothstep(-1.0, 0.35, normY)) * mix(0.32, 0.14, uIsDark) * lp;
  float bottomMeniscus = smoothstep(0.45, 1.0, normY) * mix(0.18, 0.08, uIsDark) * lp;
  glassBase = mix(glassBase, uRimColor.rgb, clamp(topSheen + bottomMeniscus, 0.0, 1.0));

  float2 domePos = uCenter + rel / (1.0 + 0.09 * lp);
  float2 uvBase = domePos - n * (6.0 * lp * edgeCurve);
  float disp = (1.35 * edgeCurve + 0.45 * edgeCurve * edgeCurve) * lp;

  half4 sR = uIcons.eval(uvBase - n * disp * 0.85);
  half4 sG = uIcons.eval(uvBase);
  half4 sB = uIcons.eval(uvBase + n * disp * 0.95);

  float3 capColor = float3(
    float(sR.r) + glassBase.r * (1.0 - float(sR.a)),
    float(sG.g) + glassBase.g * (1.0 - float(sG.a)),
    float(sB.b) + glassBase.b * (1.0 - float(sB.a))
  );

  float2 lightDir = normalize(float2(-clamp(uVelocity, -1.0, 1.0) * 0.65, -0.82));
  float specAngle = 0.5 + 0.5 * dot(n, lightDir);

  float bevelOffset = (rimDist - 1.45) / 0.85;
  float bevelBand = exp(-(bevelOffset * bevelOffset));
  float bevelStrength = bevelBand * mix(0.34, 0.92, specAngle) * lp;
  capColor = mix(capColor, uRimColor.rgb, clamp(bevelStrength * mix(0.65, 0.38, uIsDark), 0.0, 1.0));

  float contourOffset = rimDist / 0.65;
  float outerContour = exp(-(contourOffset * contourOffset));
  float3 contourRgb = mix(uShadowColor.rgb, uRimColor.rgb, mix(0.42, 0.72, specAngle));
  float contourMix = outerContour * mix(0.16, 0.30, uIsDark) * lp;
  capColor = mix(capColor, contourRgb, clamp(contourMix, 0.0, 1.0));

  float capA = insideMask;
  float4 capPremul = float4(capColor * capA, capA);
  float4 outColor = capPremul + shadowPremul * (1.0 - capA);
  return half4(clamp(outColor, 0.0, 1.0));
}
`;

let cachedEffect: SkRuntimeEffect | null | undefined;

/** Lazily compiles and caches the Skia SkSL Liquid Glass loupe RuntimeEffect. */
export function getBottomTabBarLoupeEffect(): SkRuntimeEffect | null {
  if (cachedEffect !== undefined) {
    return cachedEffect;
  }
  try {
    cachedEffect = Skia.RuntimeEffect.Make(BOTTOM_TAB_BAR_LOUPE_SKSL) ?? null;
  } catch {
    cachedEffect = null;
  }
  return cachedEffect;
}
