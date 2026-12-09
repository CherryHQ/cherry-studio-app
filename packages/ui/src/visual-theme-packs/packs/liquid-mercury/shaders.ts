import { SKSL_OPTICAL_HELPERS, SKSL_PILL_GEOMETRY } from '../../engine/sksl-primitives';

/**
 * SkSL runtime shaders for Liquid Mercury (brushed titanium & specular molten chrome, zero rainbow).
 *
 * Rules: reuse shared pill SDF/fade primitives, avoid pow() and inverted smoothstep(hi, lo, x);
 * return premultiplied half4.
 */

export const LIQUID_MERCURY_SHADER_IDS = {
  approval: 'liquid-mercury/approval-v2',
  composer: 'liquid-mercury/composer-v2',
  thinking: 'liquid-mercury/thinking-v2',
  voice: 'liquid-mercury/voice-v2',
} as const;

const MERCURY_HELPERS = `
${SKSL_PILL_GEOMETRY}
${SKSL_OPTICAL_HELPERS}

float spec8(float c) {
  float v = max(0.0, c);
  float v2 = v * v;
  float v4 = v2 * v2;
  return v4 * v4;
}

float2 mercuryRibbon(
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
    sin(uv.x * 3.14159265 * freq + phase) * 0.64 +
    cos(uv.x * 3.14159265 * (freq * 1.6) - phase * 0.72) * 0.36;
  float dy = uv.y - (yBase + wave * amp);
  float crestDist = (dy * resY) / max(1.0, lineWidth);
  float crest = exp(-(crestDist * crestDist) * 1.35);
  float curtain =
    step(0.0, dy) * exp(-dy / max(0.06, curtainDepth)) * smoothstep(0.0, 0.04, dy);
  return float2(crest, curtain);
}
`;

export const LIQUID_MERCURY_COMPOSER_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uActive;
uniform float uStreaming;
uniform float uCornerRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uOpacity;
uniform float uColorScheme;

${MERCURY_HELPERS}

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
  float surf = sin(tau * 3.0 - uTime * 1.8) * 0.5 + cos(tau * 2.0 + uTime * 1.1) * 0.5;
  float speed = mix(1.0, 1.35, clamp(uStreaming, 0.0, 1.0));
  float bladeA = spec8(cos(tau - uTime * 1.45 * speed + surf * 0.35));
  float bladeB = spec8(cos(tau + uTime * 1.15 * speed + 2.2));
  float sheen = clamp(bladeA + bladeB * 0.85, 0.0, 1.25);

  float rimDist = abs(d - 0.15);
  float bezel = exp(-(rimDist * rimDist) * 1.05);
  float innerCore = exp(-(rimDist * rimDist) * 2.2);
  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float glow = exp(-(outD * outD) * 0.048) * bleedFade * (0.16 + 0.84 * sheen) * step(-1.2, d);

  float3 lightMetal = float3(0.40, 0.46, 0.56);
  float3 darkMetal = float3(0.28, 0.32, 0.40);
  float3 shadowMetal = mix(lightMetal, darkMetal, uColorScheme);
  float3 brightChrome = mix(float3(0.86, 0.91, 0.98), float3(0.96, 0.98, 1.0), uColorScheme);
  float3 mercury = mix(shadowMetal, brightChrome, clamp(0.18 + sheen * 0.82, 0.0, 1.0));

  float restingRim = mix(0.28, 0.44, uColorScheme);
  float activeRim = mix(0.66, 0.54, uColorScheme);
  float alpha = clamp(
    (bezel * (restingRim + activeRim * sheen) + glow * mix(0.18, 0.34, uColorScheme)) * presence,
    0.0,
    0.96
  );
  float3 rgb = mercury + float3(1.0) * innerCore * sheen * mix(0.28, 0.62, uColorScheme);
  return half4(half3(clamp(rgb, 0.0, 1.0) * alpha), half(alpha));
}
`;

export const LIQUID_MERCURY_VOICE_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uPhaseCode;
uniform float uPresence;
uniform float uAudioLevel;
uniform float uAudioPeak;
uniform float uPlacement;
uniform float uColorScheme;

${MERCURY_HELPERS}

half4 main(float2 position) {
  if (uPresence <= 0.002) {
    return half4(0.0);
  }

  float2 uv = position / max(float2(1.0), uResolution);
  float resY = max(1.0, uResolution.y);
  float isBackdrop = step(0.5, uPlacement);
  float isDark = step(0.5, uColorScheme);
  float flowSpeed = uPhaseCode > 2.5 ? 0.65 : (uPhaseCode < 1.5 ? 0.55 : 1.0);
  float cadence = 0.65 + clamp(uAudioLevel * 0.95 + uAudioPeak * 0.42, 0.0, 1.35);

  if (isBackdrop > 0.5) {
    float sheen = spec8(cos((uv.x - 0.5) * 4.5 + sin(uTime * 1.4 * flowSpeed)));
    float mist = exp(-dot(uv - float2(0.5, 0.48), uv - float2(0.5, 0.48)) * 3.4);
    float topFeather = voiceBackdropVerticalFade(uv.y);
    float alpha = clamp(
      mist * (0.34 + sheen * 0.48) * topFeather * uPresence * mix(0.32, 0.44, uColorScheme),
      0.0,
      0.52
    );
    float3 lightBackdropRgb = mix(float3(0.28, 0.34, 0.44), float3(0.76, 0.82, 0.90), sheen * 0.8);
    float3 darkBackdropRgb = mix(float3(0.24, 0.28, 0.36), float3(0.92, 0.95, 1.0), sheen * 0.85);
    float3 rgb = mix(lightBackdropRgb, darkBackdropRgb, isDark);
    return half4(half3(rgb * alpha), half(alpha));
  }

  float2 r1 = mercuryRibbon(uv, resY, 0.28, 0.092 * cadence, 2.1, uTime * 2.1 * flowSpeed, 2.1, 0.16);
  float2 r2 = mercuryRibbon(uv, resY, 0.40, 0.105 * cadence, 1.7, -uTime * 1.7 * flowSpeed + 1.4, 2.0, 0.15);
  float2 r3 = mercuryRibbon(uv, resY, 0.52, 0.086 * cadence, 2.5, uTime * 2.5 * flowSpeed + 2.8, 2.2, 0.13);

  float specA = spec8(cos((uv.x - 0.5) * 4.5 + sin(uTime * 1.6 * flowSpeed)));
  float specB = spec8(cos((uv.x - 0.5) * 6.0 - cos(uTime * 1.2 * flowSpeed)));

  float crests = softEnergy(r1.x + r2.x * 0.9 + r3.x);
  float curtains = softEnergy(r1.y * 0.55 + r2.y * 0.50 + r3.y * 0.45);
  float specMask = max(specA, specB);

  // Light mode uses deep brushed gunmetal-titanium body + narrow silver speculars (>4:1 contrast).
  float3 lightBody = mix(float3(0.16, 0.21, 0.29), float3(0.38, 0.45, 0.56), clamp(crests * 0.72, 0.0, 1.0));
  float3 lightRgb = mix(lightBody, float3(0.90, 0.94, 0.98), clamp(specMask * (0.45 + 0.55 * crests), 0.0, 0.92));

  float3 darkBody = mix(float3(0.22, 0.25, 0.32), float3(0.92, 0.95, 1.0), clamp(specA * 0.65 + specB * 0.55 + crests * 0.42, 0.0, 1.0));
  float3 darkRgb = darkBody + float3(1.0) * (r1.x * (0.35 + specA * 0.55) + r3.x * (0.25 + specB * 0.55)) * 0.85;

  float3 rgb = mix(lightRgb, darkRgb, isDark);
  float vFade = voiceEdgeFade(uv, uResolution) * voiceStageVerticalFade(uv.y);
  float alpha = clamp(
    (curtains * 0.68 + crests * 0.88) * vFade * uPresence * mix(0.90, 0.94, uColorScheme),
    0.0,
    0.94
  );
  return half4(half3(clamp(rgb, 0.0, 1.0) * alpha), half(alpha));
}
`;

export const LIQUID_MERCURY_APPROVAL_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uVariant;
uniform float uSubmitting;
uniform float uTopRadius;
uniform float uCornerCurve;
uniform float uBleed;
uniform float uColorScheme;

${MERCURY_HELPERS}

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
  float flow = uSubmitting > 0.5 ? uTime * 3.2 : 0.7;
  float spec = spec8(sin(uvX * 6.2831853 + flow));

  float sideFade = isCollapsed > 0.5
    ? smoothstep(0.06, 0.24, uvX) * (1.0 - smoothstep(0.76, 0.94, uvX)) * (1.0 - smoothstep(0.28, 0.85, yNorm))
    : (1.0 - smoothstep(0.16, 0.72, yNorm)) * smoothstep(0.02, 0.14, uvX) * (1.0 - smoothstep(0.86, 0.98, uvX));

  float rimDist = abs(d - 0.2);
  float rim = exp(-(rimDist * rimDist) * 1.15) * sideFade;
  float outD = max(0.0, d);
  float bleedFade = composerBleedFade(outD, uBleed);
  float bloom = exp(-(outD * outD) * 0.042) * bleedFade * sideFade * mix(0.24, 0.38, uColorScheme);

  float3 rgb = mix(float3(0.32, 0.38, 0.48), float3(0.98, 0.99, 1.0), spec);
  float alpha = clamp(rim * 0.92 + bloom, 0.0, 0.92);
  return half4(half3(rgb * alpha), half(alpha));
}
`;

export const LIQUID_MERCURY_THINKING_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uMode;
uniform float uColorScheme;

${MERCURY_HELPERS}

half4 main(float2 position) {
  float2 p = (position - uResolution * 0.5) / max(1.0, min(uResolution.x, uResolution.y) * 0.5);
  float r = length(p);
  float edge = 1.0 - smoothstep(0.88, 0.96, r);
  if (edge <= 0.001) {
    return half4(0.0);
  }

  float t = uTime * (uMode > 0.5 ? 1.15 : 1.0);
  float z = sqrt(max(0.0, 1.0 - r * r));
  float3 nrm = normalize(float3(p, z));
  float w = sin(p.x * 5.0 + t * 2.2) * cos(p.y * 5.0 - t * 1.8) * 0.14;
  float3 mn = normalize(nrm + float3(w, -w, 0.0));

  float studioA = spec8(dot(mn, normalize(float3(-0.55, 0.65, 0.55))));
  float studioB = spec8(dot(mn, normalize(float3(0.6, -0.4, 0.6))));
  float oneMinusZ = max(0.0, 1.0 - max(0.0, mn.z));
  float fresnel = oneMinusZ * oneMinusZ * sqrt(max(0.0001, oneMinusZ));

  float3 baseCol = mix(float3(0.18, 0.22, 0.29), float3(0.88, 0.92, 0.98), clamp(fresnel * 0.78 + studioB * 0.65, 0.0, 1.0));
  float3 rgb = clamp(baseCol + float3(1.0) * studioA * mix(0.75, 0.95, uColorScheme), 0.0, 1.0);
  return half4(half3(rgb * edge), half(edge));
}
`;
