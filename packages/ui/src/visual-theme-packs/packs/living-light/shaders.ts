import { SKSL_OPTICAL_HELPERS, SKSL_PILL_GEOMETRY } from '../../engine/sksl-primitives';

/**
 * SkSL runtime shaders for the Living Light GPU theme pack.
 *
 * Design & precision rules:
 * - Idle composer stays 100% transparent (no permanent ambient rainbow border).
 * - Focus/streaming composer renders a localized ~165deg arc-length BorderBeam comet + soft spill.
 * - Voice visualizer renders 4 intersecting silk plasma ribbons with crisp filament crests, 4-edge
 *   feathering, and soft crest compression.
 * - Coordinates, UVs, distances, uTime, and trig phase arguments use `float` / `float2`.
 * - Avoid `pow()` (Metal `powr` NaN hazard) and inverted `smoothstep(hi, lo, x)` bounds.
 * - Outputs return premultiplied `half4(half3(rgb * alpha), half(alpha))`.
 */

export const LIVING_LIGHT_SHADER_IDS = {
  approval: 'living-light/approval-v3',
  composer: 'living-light/composer-v3',
  thinking: 'living-light/thinking-v3',
  voice: 'living-light/voice-v3',
} as const;

const COMMON_GLSL_HELPERS = `
${SKSL_PILL_GEOMETRY}
${SKSL_OPTICAL_HELPERS}

float3 spectrum4(float t, float3 c1, float3 c2, float3 c3, float3 c4) {
  float s = fract(t) * 4.0;
  float3 ab = mix(c1, c2, clamp(s, 0.0, 1.0));
  float3 bc = mix(ab, c3, clamp(s - 1.0, 0.0, 1.0));
  float3 cd = mix(bc, c4, clamp(s - 2.0, 0.0, 1.0));
  return mix(cd, c1, clamp(s - 3.0, 0.0, 1.0));
}

float2 silkRibbon(
  float2 uv,
  float resY,
  float yBase,
  float amp,
  float freq,
  float phase,
  float lineWidth,
  float curtainDepth
) {
  float wave =
    sin(uv.x * 3.14159265 * freq + phase) * 0.65 +
    cos(uv.x * 3.14159265 * (freq * 1.65) - phase * 0.72) * 0.35;
  float yCurve = yBase + wave * amp;
  float dy = uv.y - yCurve;
  float crestDist = (dy * resY) / max(1.0, lineWidth);
  float crest = exp(-(crestDist * crestDist) * 1.35);
  float curtain =
    step(0.0, dy) * exp(-dy / max(0.06, curtainDepth)) * smoothstep(0.0, 0.04, dy);
  return float2(crest, curtain);
}
`;

export const LIVING_LIGHT_COMPOSER_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uActive;
uniform float uStreaming;
uniform float uCornerRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uOpacity;
uniform float uColorScheme;
uniform float4 uC1;
uniform float4 uC2;
uniform float4 uC3;
uniform float4 uC4;
uniform float4 uCore;

${COMMON_GLSL_HELPERS}

half4 main(float2 position) {
  float presence = clamp(max(uActive, uStreaming), 0.0, 1.0) * clamp(uOpacity, 0.0, 1.0);
  if (presence <= 0.002) {
    return half4(0.0);
  }

  float2 center = uResolution * 0.5;
  float2 p = position - center;
  float2 halfBox = max(float2(4.0), center - float2(uBleed));
  float d = sdPillBox(p, halfBox, min(uCornerRadius, min(halfBox.x, halfBox.y)), uCornerCurve);

  if (d < -2.0) {
    return half4(0.0);
  }

  // Arc-length perimeter phase so the ~165deg comet travels evenly around curved ends.
  float speed = mix(0.24, 0.34, clamp(uStreaming, 0.0, 1.0));
  float theta = fract(perimeterPhase(p, halfBox, uCornerRadius) - uTime * speed);

  float arcMask = smoothstep(0.54, 0.66, theta) * (1.0 - smoothstep(0.975, 1.0, theta));
  if (arcMask <= 0.001) {
    return half4(0.0);
  }

  float arcT = clamp((theta - 0.54) / 0.44, 0.0, 1.0);
  float3 col12 = mix(uC1.rgb, uC2.rgb, smoothstep(0.0, 0.34, arcT));
  float3 col23 = mix(col12, uC3.rgb, smoothstep(0.32, 0.64, arcT));
  float3 beamColor = mix(col23, uC4.rgb, smoothstep(0.60, 0.86, arcT));
  float hotHead = smoothstep(0.84, 0.965, arcT) * (1.0 - smoothstep(0.97, 1.0, theta));

  // Flush optical ribbon hugging the continuous contour + keyboard-safe outer bloom.
  float rimDist = abs(d - 0.15);
  float ribbon = exp(-(rimDist * rimDist) * 1.15) * arcMask;

  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float bloom = exp(-(outD * outD) * 0.042) * bleedFade * arcMask * mix(0.28, 0.48, uColorScheme);

  float alpha = clamp(
    (ribbon * mix(0.85, 0.96, uColorScheme) + bloom + hotHead * ribbon * 0.28) * presence,
    0.0,
    0.96
  );
  float3 rgb = mix(beamColor, uCore.rgb, clamp(hotHead * 0.88, 0.0, 0.92));
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const LIVING_LIGHT_VOICE_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uPhaseCode;
uniform float uPresence;
uniform float uAudioLevel;
uniform float uAudioPeak;
uniform float uPlacement;
uniform float uColorScheme;
uniform float4 uC1;
uniform float4 uC2;
uniform float4 uC3;
uniform float4 uC4;
uniform float4 uAmber;
uniform float4 uCore;

${COMMON_GLSL_HELPERS}

half4 main(float2 position) {
  if (uPresence <= 0.002) {
    return half4(0.0);
  }

  float2 uv = position / max(float2(1.0), uResolution);
  float resY = max(1.0, uResolution.y);
  float isBackdrop = step(0.5, uPlacement);
  float isDark = step(0.5, uColorScheme);

  float flowSpeed = uPhaseCode > 2.5 ? 0.65 : (uPhaseCode < 1.5 ? 0.55 : 1.0);
  float cadence = 0.62 + clamp(uAudioLevel * 0.95 + uAudioPeak * 0.45, 0.0, 1.35);

  if (isBackdrop > 0.5) {
    float2 b1Pos = float2(0.26 + 0.12 * sin(uTime * 0.8 * flowSpeed), 0.42);
    float2 b2Pos = float2(0.74 + 0.12 * cos(uTime * 0.7 * flowSpeed), 0.48);
    float2 b3Pos = float2(0.5, 0.64);
    float b1 = exp(-dot(uv - b1Pos, uv - b1Pos) * 3.2);
    float b2 = exp(-dot(uv - b2Pos, uv - b2Pos) * 3.4);
    float b3 = exp(-dot(uv - b3Pos, uv - b3Pos) * 3.8);
    float boost = 0.76 + 0.38 * uAudioLevel;
    float mistEnergy = (b1 * 0.48 + b2 * 0.44 + b3 * 0.36) * boost;
    float3 mistAccum = (uC1.rgb * (b1 * 0.48) + uC3.rgb * (b2 * 0.44) + uC4.rgb * (b3 * 0.36)) * boost;
    float vBackdrop = voiceBackdropVerticalFade(uv.y);
    float backdropAlpha = clamp(
      softEnergy(mistEnergy) * vBackdrop * uPresence * mix(0.24, 0.48, uColorScheme),
      0.0,
      0.54
    );
    float3 backdropRgb = mistAccum / max(0.001, mistEnergy);
    return half4(half3(clamp(backdropRgb, 0.0, 1.0) * backdropAlpha), half(backdropAlpha));
  }

  // 4 intersecting volumetric silk ribbons sweeping across the standalone voice stage.
  float2 r1 = silkRibbon(uv, resY, 0.26, 0.095 * cadence, 2.2, uTime * 2.1 * flowSpeed, 2.2, 0.16);
  float2 r2 = silkRibbon(uv, resY, 0.37, 0.105 * cadence, 1.8, -uTime * 1.7 * flowSpeed + 1.4, 2.0, 0.15);
  float2 r3 = silkRibbon(uv, resY, 0.48, 0.09 * cadence, 2.6, uTime * 2.5 * flowSpeed + 3.0, 2.4, 0.14);
  float2 r4 = silkRibbon(uv, resY, 0.57, 0.075 * cadence, 2.1, -uTime * 2.2 * flowSpeed + 4.4, 1.8, 0.12);

  float3 g1 = mix(uC1.rgb, uC2.rgb, uv.x);
  float3 g2 = mix(uC2.rgb, uC3.rgb, uv.x);
  float3 g3 = mix(uC4.rgb, uC1.rgb, uv.x);
  float3 g4 = mix(uAmber.rgb, uC3.rgb, uv.x);

  float centerMask = smoothstep(0.08, 0.46, uv.x) * (1.0 - smoothstep(0.54, 0.92, uv.x));
  float3 crestCore1 = mix(g1 * 0.85, mix(g1, uCore.rgb, 0.72 * centerMask), isDark);
  float3 crestCore2 = mix(g2 * 0.85, mix(g2, uCore.rgb, 0.68 * centerMask), isDark);
  float3 crestCore3 = mix(g3 * 0.85, mix(g3, uCore.rgb, 0.76 * centerMask), isDark);
  float3 crestCore4 = mix(g4 * 0.85, mix(g4, uCore.rgb, 0.62 * centerMask), isDark);

  float3 accum =
    g1 * (r1.y * 0.28) + crestCore1 * (r1.x * 0.68) +
    g2 * (r2.y * 0.26) + crestCore2 * (r2.x * 0.62) +
    g3 * (r3.y * 0.30) + crestCore3 * (r3.x * 0.74) +
    g4 * (r4.y * 0.20) + crestCore4 * (r4.x * 0.48);

  float2 centerDelta = uv - float2(0.5, 0.44);
  float centerBloom = exp(-dot(centerDelta, centerDelta) * 5.0) * (0.14 + 0.18 * uAudioLevel);
  float3 bloomColor = mix(uC1.rgb, uC4.rgb, 0.5 + 0.35 * sin(uTime * 0.8)) * centerBloom;
  accum += bloomColor;

  float linearEnergy =
    r1.x * 0.68 + r2.x * 0.62 + r3.x * 0.74 + r4.x * 0.48 +
    (r1.y * 0.28 + r2.y * 0.26 + r3.y * 0.30 + r4.y * 0.20) +
    centerBloom;
  float crestEnergy = softEnergy(r1.x * 0.64 + r2.x * 0.58 + r3.x * 0.70 + r4.x * 0.44);
  float curtainEnergy = softEnergy((r1.y + r2.y + r3.y + r4.y) * 0.22);
  float rawEnergy = crestEnergy + curtainEnergy * 0.78 + centerBloom;

  float vFade = voiceEdgeFade(uv, uResolution) * voiceStageVerticalFade(uv.y);
  float stageScale = mix(0.86, 1.0, uColorScheme);

  float alpha = clamp(rawEnergy * vFade * uPresence * stageScale, 0.0, 0.94);
  float3 rgb = accum / max(0.001, linearEnergy);
  return half4(half3(clamp(rgb, 0.0, 1.0) * alpha), half(alpha));
}
`;

export const LIVING_LIGHT_APPROVAL_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uVariant;
uniform float uSubmitting;
uniform float uTopRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uColorScheme;
uniform float4 uC1;
uniform float4 uC4;
uniform float4 uAmber;
uniform float4 uEmerald;
uniform float4 uCore;

${COMMON_GLSL_HELPERS}

half4 main(float2 position) {
  float2 center = uResolution * 0.5;
  float isCollapsed = step(1.5, uVariant);
  float2 p = position - center;
  float2 halfBox = max(float2(6.0), center - float2(uBleed));
  float radius = isCollapsed > 0.5 ? halfBox.y : min(uTopRadius, min(halfBox.x, halfBox.y));

  float2 evalP = isCollapsed > 0.5 ? p : float2(p.x, min(p.y, halfBox.y * 0.45));
  float d = sdPillBox(evalP, halfBox, radius, uCornerCurve);

  if (d < -2.0) {
    return half4(0.0);
  }

  float speed = mix(1.0, 1.85, uSubmitting);
  float uvX = clamp(position.x / max(1.0, uResolution.x), 0.0, 1.0);
  float yNorm = clamp(position.y / max(1.0, uResolution.y), 0.0, 1.0);

  // Flowing Amber -> Emerald -> Cyan -> Cobalt optical top-rim gradient.
  float3 spec = spectrum4(
    uvX * 0.5 - uTime * 0.22 * speed,
    uAmber.rgb,
    uEmerald.rgb,
    uC4.rgb,
    uC1.rgb
  );

  float rimDist = abs(d - 0.2);
  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float darkScale = mix(0.76, 1.0, uColorScheme);

  float sideFade = isCollapsed > 0.5
    ? smoothstep(0.06, 0.24, uvX) * (1.0 - smoothstep(0.76, 0.94, uvX)) * (1.0 - smoothstep(0.28, 0.85, yNorm))
    : (1.0 - smoothstep(0.16, 0.78, yNorm));

  float bloomMask = isCollapsed > 0.5
    ? sideFade
    : (1.0 - smoothstep(0.0, 0.38, yNorm));

  float rim = exp(-(rimDist * rimDist) * 1.15) * sideFade;
  float bloom = exp(-(outD * outD) * 0.042) * bleedFade * bloomMask * mix(0.28, 0.52, uColorScheme);

  float highlight = exp(-(uvX - 0.5) * (uvX - 0.5) * 8.0) * 0.35;
  float3 rgb = mix(spec, uCore.rgb, clamp(highlight * sideFade, 0.0, 0.55));
  float alpha = clamp((rim * 0.92 + bloom) * darkScale, 0.0, 0.94);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const LIVING_LIGHT_THINKING_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uMode;
uniform float uColorScheme;
uniform float4 uC1;
uniform float4 uC3;
uniform float4 uC4;
uniform float4 uCore;
uniform float4 uOrbBase;

${COMMON_GLSL_HELPERS}

half4 main(float2 position) {
  float2 uv = (position - uResolution * 0.5) / max(1.0, min(uResolution.x, uResolution.y) * 0.5);
  float r = length(uv);
  if (r > 1.0) {
    return half4(0.0);
  }

  float t = uTime * (uMode > 0.5 ? 1.15 : 1.0);
  float sphereMask = 1.0 - smoothstep(0.84, 0.96, r);

  // 3 orbiting optical light masses inside the volumetric glass orb.
  float2 p1 = float2(cos(t * 2.1), sin(t * 1.8)) * 0.36;
  float2 p2 = float2(cos(t * 1.7 + 2.2), sin(t * 2.2 + 2.2)) * 0.36;
  float2 p3 = float2(cos(t * 1.9 + 4.3), sin(t * 1.5 + 4.3)) * 0.32;

  float d1 = length(uv - p1);
  float d2 = length(uv - p2);
  float d3 = length(uv - p3);

  float w1 = exp(-(d1 * d1) * 3.8);
  float w2 = exp(-(d2 * d2) * 4.2);
  float w3 = exp(-(d3 * d3) * 4.2);

  float3 darkOrb =
    uOrbBase.rgb + uC1.rgb * (w1 * 0.85) + uC3.rgb * (w2 * 0.78) + uC4.rgb * (w3 * 0.85);
  float3 lightOrb = uOrbBase.rgb;
  lightOrb = mix(lightOrb, lightOrb * uC1.rgb, clamp(w1 * 0.82, 0.0, 0.88));
  lightOrb = mix(lightOrb, lightOrb * uC3.rgb, clamp(w2 * 0.76, 0.0, 0.84));
  lightOrb = mix(lightOrb, lightOrb * uC4.rgb, clamp(w3 * 0.82, 0.0, 0.88));
  float3 orbColor = mix(lightOrb, darkOrb, step(0.5, uColorScheme));

  // Specular top-left glass reflection & Fresnel rim sheen.
  float2 specPos = uv - float2(-0.20, -0.24);
  float spec = exp(-dot(specPos, specPos) * 14.0) * mix(0.42, 0.72, uColorScheme);
  float rimSheen = exp(-((r - 0.80) * (r - 0.80)) * 28.0) * 0.28;
  orbColor = mix(orbColor, uCore.rgb, clamp(spec + rimSheen, 0.0, 0.85));

  float outerHalo = (1.0 - smoothstep(0.82, 1.0, r)) * mix(0.18, 0.34, uColorScheme);
  float alpha = clamp(max(sphereMask * 0.96, outerHalo), 0.0, 0.98);
  float3 finalRgb = mix(uC1.rgb, clamp(orbColor, 0.0, 1.0), sphereMask);
  return half4(half3(finalRgb * alpha), half(alpha));
}
`;
