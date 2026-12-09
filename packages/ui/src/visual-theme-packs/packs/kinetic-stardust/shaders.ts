import { SKSL_OPTICAL_HELPERS, SKSL_PILL_GEOMETRY } from '../../engine/sksl-primitives';

/**
 * SkSL runtime shaders for Kinetic Stardust (single-pass procedural high-DPI micro-dot field).
 *
 * Rules: cell-center boundary gating to eliminate sliced dots, unified Stage/Backdrop pitch on
 * full-screen Voice with adaptive gallery density, zero pow()/inverted smoothstep(), premultiplied half4.
 */

export const KINETIC_STARDUST_SHADER_IDS = {
  approval: 'kinetic-stardust/approval-v2',
  composer: 'kinetic-stardust/composer-v2',
  thinking: 'kinetic-stardust/thinking-v2',
  voice: 'kinetic-stardust/voice-v2',
} as const;

const STARDUST_HELPERS = `
${SKSL_PILL_GEOMETRY}
${SKSL_OPTICAL_HELPERS}

float hash21(float2 p) {
  float2 q = fract(p * float2(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

float microDotMask(float2 px, float pitch, float rDot) {
  float2 loc = fract(px / pitch) - 0.5;
  float rVis = smoothstep(0.03, 0.09, rDot);
  float circle = 1.0 - smoothstep(max(0.001, rDot - 0.12), max(0.012, rDot), length(loc));
  return circle * rVis;
}
`;

export const KINETIC_STARDUST_COMPOSER_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uActive;
uniform float uStreaming;
uniform float uCornerRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uOpacity;
uniform float uColorScheme;

${STARDUST_HELPERS}

half4 main(float2 position) {
  float presence = clamp(max(uActive, uStreaming), 0.0, 1.0) * clamp(uOpacity, 0.0, 1.0);
  if (presence <= 0.002) {
    return half4(0.0);
  }

  float2 center = uResolution * 0.5;
  float2 p = position - center;
  float2 halfBox = max(float2(4.0), center - float2(uBleed));
  float radius = min(uCornerRadius, min(halfBox.x, halfBox.y));
  float d = sdPillBox(p, halfBox, radius, uCornerCurve);
  if (d < -2.0) {
    return half4(0.0);
  }

  // Gate whole cells by their cellCenter distance so no dot disk ever overlaps the pill or keyboard edge.
  float pitch = 4.2;
  float2 cell = floor(position / pitch);
  float2 cellCenter = (cell + 0.5) * pitch - center;
  float dCell = sdPillBox(cellCenter, halfBox, radius, uCornerCurve);
  float maxBleed = min(uBleed * 0.60, 10.8);
  float innerSafe = smoothstep(pitch * 0.48, pitch * 1.05, dCell);
  float outerSafe = 1.0 - smoothstep(max(0.5, maxBleed - pitch * 0.75), max(1.0, maxBleed - pitch * 0.15), dCell);
  float cellBand = innerSafe * outerSafe;

  float phase = perimeterPhase(cellCenter, halfBox, uCornerRadius);
  float speed = mix(2.2, 3.1, clamp(uStreaming, 0.0, 1.0));
  float j = hash21(cell);

  float wave = 0.5 + 0.5 * sin(phase * 18.849556 - uTime * speed + j * 6.2831853);
  float twinkle = 0.55 + 0.45 * sin(uTime * 3.2 + j * 12.0);
  float rDot = cellBand * (0.14 + 0.24 * wave * twinkle);
  float dotMask = microDotMask(position, pitch, rDot);

  float3 darkDot = mix(float3(0.58, 0.80, 1.0), float3(1.0), wave);
  float3 lightDot = mix(float3(0.18, 0.25, 0.38), float3(0.12, 0.42, 0.88), wave);
  float3 dCol = mix(lightDot, darkDot, uColorScheme);

  float rimDist = abs(d - 0.15);
  float crispHairline = exp(-(rimDist * rimDist) * 1.4) * 0.32;
  float3 hairCol = mix(float3(0.20, 0.45, 0.90), float3(0.65, 0.86, 1.0), uColorScheme);

  float alpha = clamp((dotMask * 0.92 + crispHairline) * presence, 0.0, 0.96);
  float3 rgb = clamp(dCol * dotMask + hairCol * crispHairline, 0.0, 1.0);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const KINETIC_STARDUST_VOICE_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uPhaseCode;
uniform float uPresence;
uniform float uAudioLevel;
uniform float uAudioPeak;
uniform float uPlacement;
uniform float uColorScheme;

${STARDUST_HELPERS}

half4 main(float2 position) {
  if (uPresence <= 0.002) {
    return half4(0.0);
  }

  float2 uv = position / max(float2(1.0), uResolution);
  float isBackdrop = step(0.5, uPlacement);
  float flowSpeed = uPhaseCode > 2.5 ? 0.65 : (uPhaseCode < 1.5 ? 0.55 : 1.0);
  float cadence = 0.65 + clamp(uAudioLevel * 0.95 + uAudioPeak * 0.42, 0.0, 1.35);

  // Compact gallery previews (<=64pt) use finer 3.2pt dots; Stage (>=220pt) & Backdrop (>=340pt) share 5.2pt.
  float pitch = mix(3.2, 5.2, smoothstep(64.0, 140.0, uResolution.y));
  float2 cell = floor(position / pitch);
  float2 cellCenter = (cell + 0.5) * pitch;
  float edgeMargin = min(
    min(cellCenter.x, uResolution.x - cellCenter.x),
    min(cellCenter.y, uResolution.y - cellCenter.y)
  );
  float edgeSafe = smoothstep(pitch * 0.48, pitch * 1.15, edgeMargin);
  float j = hash21(cell);

  if (isBackdrop > 0.5) {
    float twB = 0.56 + 0.44 * sin(uTime * 2.8 * flowSpeed + j * 14.0);
    float2 orbDelta = uv - float2(0.5, 0.48);
    float orb = exp(-dot(orbDelta * float2(0.95, 1.15), orbDelta * float2(0.95, 1.15)) * 2.8);
    float topFeather = voiceBackdropVerticalFade(uv.y);
    float rBackdrop = clamp(orb * topFeather * edgeSafe * 0.38 * twB, 0.0, 0.44);
    float maskB = microDotMask(position, pitch, rBackdrop);
    float3 rgbB = mix(float3(0.18, 0.38, 0.80), float3(0.65, 0.88, 1.0), uColorScheme);
    float alphaB = clamp(maskB * uPresence * mix(0.36, 0.56, uColorScheme), 0.0, 0.56);
    return half4(half3(rgbB * alphaB), half(alphaB));
  }

  float y1 = 0.30 + (sin(uv.x * 6.9 + uTime * 2.1 * flowSpeed) * 0.65 + cos(uv.x * 11.2 - uTime * 1.5 * flowSpeed) * 0.35) * 0.095 * cadence;
  float y2 = 0.43 + (sin(uv.x * 5.6 - uTime * 1.7 * flowSpeed + 1.4) * 0.65 + cos(uv.x * 9.0 + uTime * 1.2 * flowSpeed) * 0.35) * 0.105 * cadence;
  float y3 = 0.56 + (sin(uv.x * 7.8 + uTime * 2.5 * flowSpeed + 2.8) * 0.65 + cos(uv.x * 12.6 - uTime * 1.8 * flowSpeed) * 0.35) * 0.085 * cadence;

  float bandSpread = mix(13.0, 18.0, smoothstep(64.0, 140.0, uResolution.y));
  float rawBand =
    exp(-abs(uv.y - y1) * (bandSpread + 2.0)) +
    exp(-abs(uv.y - y2) * bandSpread) +
    exp(-abs(uv.y - y3) * bandSpread);
  float rowBand = softEnergy(rawBand * 0.85) * 1.65;
  float twinkle = 0.58 + 0.42 * sin(uTime * 3.8 * flowSpeed + j * 14.0);

  float vFade = voiceEdgeFade(uv, uResolution) * voiceStageVerticalFade(uv.y);
  float rDot = clamp(rowBand * 0.25 * twinkle * vFade * edgeSafe, 0.0, 0.44);
  float dotMask = microDotMask(position, pitch, rDot);

  float crestT = clamp(rowBand * 0.52, 0.0, 1.0);
  float3 dDark = mix(float3(0.45, 0.75, 1.0), float3(1.0), crestT);
  float3 dLight = mix(float3(0.18, 0.28, 0.42), float3(0.10, 0.40, 0.86), crestT);
  float3 rgb = mix(dLight, dDark, uColorScheme);

  float alpha = clamp(dotMask * uPresence * mix(0.80, 0.92, uColorScheme), 0.0, 0.94);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const KINETIC_STARDUST_APPROVAL_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uVariant;
uniform float uSubmitting;
uniform float uTopRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uColorScheme;

${STARDUST_HELPERS}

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

  float uvX = clamp(position.x / max(1.0, uResolution.x), 0.0, 1.0);
  float yNorm = clamp(position.y / max(1.0, uResolution.y), 0.0, 1.0);
  float sideFade = isCollapsed > 0.5
    ? smoothstep(0.06, 0.24, uvX) * (1.0 - smoothstep(0.76, 0.94, uvX)) * (1.0 - smoothstep(0.28, 0.85, yNorm))
    : (1.0 - smoothstep(0.16, 0.68, yNorm)) * smoothstep(0.02, 0.14, uvX) * (1.0 - smoothstep(0.86, 0.98, uvX));

  float pitch = 4.2;
  float2 cell = floor(position / pitch);
  float2 cellCenter = (cell + 0.5) * pitch - center;
  float2 evalCellP = isCollapsed > 0.5 ? cellCenter : float2(cellCenter.x, min(cellCenter.y, halfBox.y * 0.45));
  float dCell = sdPillBox(evalCellP, halfBox, radius, uCornerCurve);
  float maxBleed = min(uBleed * 0.60, 10.8);
  float innerSafe = smoothstep(pitch * 0.48, pitch * 1.05, dCell);
  float outerSafe = 1.0 - smoothstep(max(0.5, maxBleed - pitch * 0.75), max(1.0, maxBleed - pitch * 0.15), dCell);

  float speed = mix(2.2, 5.0, uSubmitting);
  float j = hash21(cell);
  float band = innerSafe * outerSafe * sideFade;
  float tw = 0.55 + 0.45 * sin(uTime * speed + j * 10.0);
  float dotMask = microDotMask(position, pitch, band * 0.36 * tw);

  float rimDist = abs(d - 0.2);
  float rim = exp(-(rimDist * rimDist) * 1.4) * sideFade * 0.45;
  float3 rgb = mix(float3(0.15, 0.38, 0.82), float3(0.65, 0.86, 1.0), uColorScheme);
  float alpha = clamp(dotMask + rim, 0.0, 0.94);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const KINETIC_STARDUST_THINKING_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uMode;
uniform float uColorScheme;

${STARDUST_HELPERS}

half4 main(float2 position) {
  float2 p = (position - uResolution * 0.5) / max(1.0, min(uResolution.x, uResolution.y) * 0.5);
  float r = length(p);
  float edge = 1.0 - smoothstep(0.88, 0.96, r);
  if (edge <= 0.001) {
    return half4(0.0);
  }

  float t = uTime * (uMode > 0.5 ? 1.25 : 1.0);
  float ang = atan(p.y, p.x);
  float lobe = 0.5 + 0.5 * cos(ang * 5.0 - t * 3.0);
  float lobe2 = lobe * lobe;
  float lobe4 = lobe2 * lobe2;
  float orbitRing = exp(-((r - 0.58) * (r - 0.58)) * 96.0) * lobe4;
  float coreDot = exp(-(r * r) * 10.0);

  float3 bg = mix(float3(0.90, 0.93, 0.98), float3(0.08, 0.11, 0.18), uColorScheme);
  float3 fg = mix(float3(0.14, 0.36, 0.82), float3(0.68, 0.90, 1.0), uColorScheme);
  float3 rgb = mix(bg, fg, clamp(orbitRing + coreDot, 0.0, 1.0));
  return half4(half3(rgb * edge), half(edge));
}
`;
