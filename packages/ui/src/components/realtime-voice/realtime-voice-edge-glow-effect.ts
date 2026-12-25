import { Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

/**
 * Full-screen rounded-bezel perimeter glow shader inspired by iOS 18 Siri / Gemini Live,
 * tuned to a refreshing cool glacier-blue, ice-cyan, and mint-aqua palette.
 * Pixels in the central reading & avatar zone exit immediately in one branch (`d > maxReach`).
 */
const REALTIME_VOICE_EDGE_GLOW_SKSL = `
uniform float2 uResolution;
uniform float uTime;
uniform float uLevel;
uniform float uConnecting;
uniform float uThinking;
uniform float uSpeaking;
uniform float uMuted;
uniform float uIsDark;

half4 main(float2 pos) {
  float shortSide = min(uResolution.x, uResolution.y);
  if (shortSide <= 1.0) {
    return half4(0.0);
  }

  float2 halfSize = uResolution * 0.5;
  float2 rel = pos - halfSize;

  // Match modern phone display corner curvature so the edge light wraps smoothly without 45-deg creases.
  float cornerR = min(50.0, shortSide * 0.13);
  float2 q = abs(rel) - (halfSize - float2(cornerR));
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - cornerR;
  float d = max(-sd, 0.0);

  // Early exit for the calm central 80% of the screen.
  if (d > 112.0) {
    return half4(0.0);
  }

  float lv = clamp(uLevel, 0.0, 1.0) * (1.0 - 0.85 * uMuted);

  // Aspect-normalized angle around screen perimeter (-PI .. PI)
  float2 normRel = rel / max(halfSize, float2(1.0));
  float ang = atan(normRel.y, normRel.x);

  float speed = (0.78 + 0.68 * uSpeaking + 0.92 * uThinking) * (1.0 - 0.65 * uMuted);
  float t = uTime * speed;

  // Organic multi-lobe liquid undulation along the four edges
  float w1 = 0.5 + 0.5 * sin(ang * 2.0 + t * 1.25 + 0.7 * sin(ang - t * 0.65));
  float w2 = 0.5 + 0.5 * cos(ang * 3.0 - t * 1.05);
  float w3 = 0.5 + 0.5 * sin(ang * 5.0 + t * 1.95);
  float waveEnv = 0.46 * w1 + 0.34 * w2 + 0.20 * w3;

  // Gently favor lower & side edges during speech so the top title stays extra calm
  float bottomBias = 0.88 + 0.24 * clamp(normRel.y * 0.5 + 0.5, 0.0, 1.0);

  // Connecting: dual opposing comet arcs sweeping smoothly around the bezel
  float connectSweep = 0.30 + 0.70 * pow(0.5 + 0.5 * cos(ang * 2.0 - uTime * 2.7), 2.4);
  // Thinking: rhythmic 3-petal circulation
  float thinkSweep = 0.48 + 0.52 * pow(0.5 + 0.5 * sin(ang * 3.0 - uTime * 2.5), 1.8);

  float perimeterMod = mix(1.0, connectSweep, uConnecting) * mix(1.0, thinkSweep, uThinking);

  // Two-tier optical falloff: crisp glass bezel rim + soft breathing inward wash
  float rimSpan = (5.0 + 6.5 * lv + 2.0 * uThinking) * (1.0 - 0.45 * uMuted);
  float washSpan =
    (18.0 + 12.0 * waveEnv + lv * (26.0 + 24.0 * waveEnv) * mix(0.85, 1.15, uSpeaking)) *
    bottomBias *
    (1.0 - 0.52 * uMuted);

  float rim = exp(-d / max(rimSpan, 1.0));
  float wash = exp(-d / max(washSpan, 1.0)) * (1.0 - smoothstep(washSpan * 1.8, 110.0, d));

  // Cool glacier-blue, arctic-cyan, and mint-aqua palette
  float3 glacierBlue = float3(0.14, 0.56, 0.97);
  float3 iceCyan = float3(0.13, 0.78, 0.95);
  float3 mintAqua = float3(0.22, 0.86, 0.75);
  float3 frostCrest = float3(0.76, 0.95, 1.00);

  float cPhase1 = 0.5 + 0.5 * sin(ang + uTime * 0.52 + waveEnv * 1.1);
  float cPhase2 = 0.5 + 0.5 * cos(ang * 2.0 - uTime * 0.44);

  float3 ribbon = mix(glacierBlue, iceCyan, cPhase1);
  ribbon = mix(ribbon, mintAqua, cPhase2 * 0.66);

  // Bright crystalline rim highlight on dark canvas; crisp saturated pigment on light canvas
  float3 rimTint = mix(
    mix(glacierBlue, mintAqua, cPhase2 * 0.5),
    mix(ribbon, frostCrest, 0.48),
    uIsDark
  );

  float basePresence = (0.34 + 0.56 * lv + 0.14 * uThinking + 0.10 * uConnecting) * (1.0 - 0.72 * uMuted);
  float lightBoost = mix(1.12, 1.0, uIsDark);

  float rimAlpha = rim * (0.42 + 0.46 * lv) * perimeterMod * lightBoost;
  float washAlpha = wash * (0.24 + 0.38 * waveEnv) * basePresence * perimeterMod * lightBoost;

  float alpha = clamp(rimAlpha + washAlpha * (1.0 - rimAlpha * 0.6), 0.0, 0.92);
  if (alpha <= 0.002) {
    return half4(0.0);
  }

  float rimShare = clamp(rimAlpha / max(rimAlpha + washAlpha, 0.0001), 0.0, 1.0);
  float3 color = mix(ribbon, rimTint, rimShare);
  return half4(half3(color * alpha), half(alpha));
}
`;

let cachedEdgeGlowEffect: SkRuntimeEffect | null | undefined;

export function getRealtimeVoiceEdgeGlowEffect(): SkRuntimeEffect | null {
  if (cachedEdgeGlowEffect !== undefined) return cachedEdgeGlowEffect;
  try {
    cachedEdgeGlowEffect = Skia.RuntimeEffect?.Make(REALTIME_VOICE_EDGE_GLOW_SKSL) ?? null;
  } catch {
    cachedEdgeGlowEffect = null;
  }
  return cachedEdgeGlowEffect;
}
