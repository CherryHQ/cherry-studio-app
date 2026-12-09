import { SKSL_OPTICAL_HELPERS, SKSL_PILL_GEOMETRY } from '../../engine/sksl-primitives';

/**
 * SkSL runtime shaders for Solar Amber (obsidian eclipse & blackbody golden corona flares).
 *
 * Rules: strictly 2π-periodic circle flares (zero atan seam), soft crest compression (no flat white
 * clipping), shared pill/edge primitives, zero pow()/inverted smoothstep(), premultiplied half4.
 */

export const SOLAR_AMBER_SHADER_IDS = {
  approval: 'solar-amber/approval-v2',
  composer: 'solar-amber/composer-v2',
  thinking: 'solar-amber/thinking-v2',
  voice: 'solar-amber/voice-v2',
} as const;

const SOLAR_HELPERS = `
${SKSL_PILL_GEOMETRY}
${SKSL_OPTICAL_HELPERS}

float3 solarPalette(float heat, float isDark) {
  float3 ember = mix(float3(0.76, 0.30, 0.05), float3(0.62, 0.19, 0.04), isDark);
  float3 amber = mix(float3(0.88, 0.48, 0.06), float3(0.98, 0.65, 0.14), isDark);
  float3 gold = mix(float3(0.96, 0.72, 0.22), float3(1.0, 0.89, 0.54), isDark);
  float3 core = float3(1.0, 0.98, 0.92);
  float3 c1 = mix(ember, amber, smoothstep(0.0, 0.45, heat));
  float3 c2 = mix(c1, gold, smoothstep(0.35, 0.78, heat));
  return mix(c2, core, smoothstep(0.82, 0.99, heat) * mix(0.32, 0.68, isDark));
}

float2 solarRibbon(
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
    cos(uv.x * 3.14159265 * (freq * 1.6) - phase * 0.72) * 0.35;
  float dy = uv.y - (yBase + wave * amp);
  float crestDist = (dy * resY) / max(1.0, lineWidth);
  float crest = exp(-(crestDist * crestDist) * 1.35);
  float curtain =
    step(0.0, dy) * exp(-dy / max(0.06, curtainDepth)) * smoothstep(0.0, 0.04, dy);
  return float2(crest, curtain);
}
`;

export const SOLAR_AMBER_COMPOSER_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uActive;
uniform float uStreaming;
uniform float uCornerRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uOpacity;
uniform float uColorScheme;

${SOLAR_HELPERS}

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

  float phase = perimeterPhase(p, halfBox, uCornerRadius);
  float tau = phase * 6.2831853;
  float2 dir = float2(cos(tau), sin(tau));
  float speed = mix(1.25, 1.85, clamp(uStreaming, 0.0, 1.0));
  float flare = periodicCircleFlare(dir, max(0.0, d) * 0.08, uTime * speed);

  // Localized directional solar flare arc with a whisper-thin resting corona rim (zero atan seam).
  float arcPos = fract(phase - uTime * speed * 0.14);
  float arcMask = smoothstep(0.46, 0.68, arcPos) * (1.0 - smoothstep(0.96, 1.0, arcPos));
  float restingBase = mix(0.14, 0.24, uColorScheme);
  float rimEnvelope = restingBase + (1.0 - restingBase) * arcMask;
  float heat = clamp(0.24 + arcMask * 0.54 + (flare - 0.5) * 0.38, 0.0, 0.94);

  float rimDist = abs(d - 0.15);
  float rim = exp(-(rimDist * rimDist) * 1.1) * rimEnvelope;
  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float corona =
    exp(-(outD * outD) * 0.042) * bleedFade * (0.28 + 0.72 * arcMask) * (0.65 + 0.35 * flare) * step(-1.2, d);

  float3 solar = solarPalette(heat, uColorScheme);
  float alpha = clamp(
    (rim * mix(0.82, 0.94, uColorScheme) + corona * mix(0.24, 0.44, uColorScheme)) * presence,
    0.0,
    0.96
  );
  return half4(half3(solar * alpha), half(alpha));
}
`;

export const SOLAR_AMBER_VOICE_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uPhaseCode;
uniform float uPresence;
uniform float uAudioLevel;
uniform float uAudioPeak;
uniform float uPlacement;
uniform float uColorScheme;

${SOLAR_HELPERS}

half4 main(float2 position) {
  if (uPresence <= 0.002) {
    return half4(0.0);
  }

  float2 uv = position / max(float2(1.0), uResolution);
  float resY = max(1.0, uResolution.y);
  float isBackdrop = step(0.5, uPlacement);
  float flowSpeed = uPhaseCode > 2.5 ? 0.65 : (uPhaseCode < 1.5 ? 0.55 : 1.0);
  float cadence = 0.65 + clamp(uAudioLevel * 0.95 + uAudioPeak * 0.42, 0.0, 1.35);

  if (isBackdrop > 0.5) {
    float2 dirB = float2(cos(uv.x * 6.2831853), sin(uv.x * 6.2831853));
    float flare = periodicCircleFlare(dirB, uv.y * 2.4, uTime * flowSpeed);
    float glow = exp(-dot(uv - float2(0.5, 0.48), uv - float2(0.5, 0.48)) * 3.4);
    float topFeather = voiceBackdropVerticalFade(uv.y);
    float alpha = clamp(
      glow * (0.46 + 0.44 * flare) * topFeather * uPresence * mix(0.28, 0.48, uColorScheme),
      0.0,
      0.54
    );
    float3 rgb = solarPalette(clamp(0.32 + flare * 0.56, 0.0, 0.92), uColorScheme);
    return half4(half3(rgb * alpha), half(alpha));
  }

  float2 r1 = solarRibbon(uv, resY, 0.28, 0.092 * cadence, 2.1, uTime * 2.0 * flowSpeed, 2.2, 0.16);
  float2 r2 = solarRibbon(uv, resY, 0.41, 0.105 * cadence, 1.7, -uTime * 1.6 * flowSpeed + 1.4, 2.0, 0.15);
  float2 r3 = solarRibbon(uv, resY, 0.53, 0.086 * cadence, 2.5, uTime * 2.4 * flowSpeed + 2.8, 2.2, 0.14);

  float2 dirS = float2(cos(uv.x * 6.2831853), sin(uv.x * 6.2831853));
  float flare = periodicCircleFlare(dirS, uv.y * 2.6, uTime * flowSpeed);
  float crests = softEnergy((r1.x + r2.x * 0.9 + r3.x) * 0.85);
  float curtains = softEnergy((r1.y * 0.48 + r2.y * 0.45 + r3.y * 0.42) * 0.95);
  float heat = clamp(curtains * 0.46 + crests * 0.44 + flare * 0.18, 0.0, 0.94);

  float vFade = voiceEdgeFade(uv, uResolution) * voiceStageVerticalFade(uv.y);
  float alpha = clamp(
    (curtains * 0.72 + crests * 0.78) * vFade * uPresence * mix(0.68, 0.94, uColorScheme),
    0.0,
    0.94
  );
  float3 rgb = solarPalette(heat, uColorScheme);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const SOLAR_AMBER_APPROVAL_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uVariant;
uniform float uSubmitting;
uniform float uTopRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uColorScheme;

${SOLAR_HELPERS}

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
  float flow = uSubmitting > 0.5 ? uTime * 3.0 : 0.4;
  float f = 0.5 + 0.5 * sin(uvX * 5.0 + flow);

  float sideFade = isCollapsed > 0.5
    ? smoothstep(0.06, 0.24, uvX) * (1.0 - smoothstep(0.76, 0.94, uvX)) * (1.0 - smoothstep(0.28, 0.85, yNorm))
    : (1.0 - smoothstep(0.16, 0.68, yNorm)) * smoothstep(0.02, 0.14, uvX) * (1.0 - smoothstep(0.86, 0.98, uvX));

  float rimDist = abs(d - 0.2);
  float rim = exp(-(rimDist * rimDist) * 1.1) * sideFade;
  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float bloom = exp(-(outD * outD) * 0.042) * bleedFade * sideFade * mix(0.32, 0.52, uColorScheme);

  float3 rgb = solarPalette(0.35 + f * 0.55, uColorScheme);
  float alpha = clamp((rim * 0.94 + bloom) * mix(0.82, 1.0, uColorScheme), 0.0, 0.94);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const SOLAR_AMBER_THINKING_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uMode;
uniform float uColorScheme;

${SOLAR_HELPERS}

half4 main(float2 position) {
  float2 p = (position - uResolution * 0.5) / max(1.0, min(uResolution.x, uResolution.y) * 0.5);
  float r = length(p);
  float edge = 1.0 - smoothstep(0.88, 0.96, r);
  if (edge <= 0.001) {
    return half4(0.0);
  }

  float t = uTime * (uMode > 0.5 ? 1.2 : 1.0);
  float2 dir = r > 0.001 ? p / r : float2(1.0, 0.0);
  float flare = periodicCircleFlare(dir, r * 1.8, t);
  float ring = smoothstep(0.28, 0.64, r) * (0.64 + 0.52 * flare);
  float3 umbra = mix(float3(0.22, 0.12, 0.04), float3(0.05, 0.03, 0.02), uColorScheme);
  float3 corona = solarPalette(clamp(ring, 0.0, 0.94), uColorScheme);
  float3 rgb = mix(umbra, corona, smoothstep(0.28, 0.62, r + flare * 0.18));
  return half4(half3(rgb * edge), half(edge));
}
`;
