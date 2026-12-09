/**
 * Shared SkSL geometry, arc-length perimeter mapping, edge-feathering, and energy-compression
 * helpers reused across GPU material packs.
 *
 * All functions strictly follow Metal/SkSL safety rules:
 * - Zero `pow()` calls (Metal `powr` NaN hazard).
 * - Zero inverted `smoothstep(hi, lo, x)` bounds.
 * - Strictly 2π-periodic trig on circle coordinates to prevent `atan` branch-cut seams.
 */

export const SKSL_PILL_GEOMETRY = `
float sdPillBox(float2 p, float2 b, float r, float continuous) {
  float rc = clamp(r, 0.0, min(b.x, b.y));
  float2 q = abs(p) - b + float2(rc);
  float2 qPos = max(q, 0.0);
  float l2 = length(qPos);
  float2 n = rc > 0.0 ? qPos / rc : float2(0.0);
  float2 n2 = n * n;
  float sum4 = n2.x * n2.x + n2.y * n2.y;
  float l4 = sum4 > 0.0 ? sqrt(sqrt(sum4)) * rc : 0.0;
  float cornerDist = mix(l2, mix(l2, l4, 0.36), clamp(continuous, 0.0, 1.0));
  return min(max(q.x, q.y), 0.0) + cornerDist - rc;
}

float perimeterPhase(float2 p, float2 b, float r) {
  float rc = clamp(r, 0.0, min(b.x, b.y));
  float sx = max(0.0, b.x - rc);
  float sy = max(0.0, b.y - rc);
  float arc = 1.57079633 * rc;
  float topLen = 2.0 * sx;
  float rightLen = 2.0 * sy;
  float total = max(1.0, 2.0 * topLen + 2.0 * rightLen + 4.0 * arc);
  float ax = abs(p.x);
  float ay = abs(p.y);
  float s = 0.0;

  if (ax > sx && ay > sy) {
    float dx = ax - sx;
    float dy = ay - sy;
    if (p.x >= 0.0 && p.y < 0.0) {
      s = topLen + rc * atan(dx, max(0.0001, dy));
    } else if (p.x >= 0.0 && p.y >= 0.0) {
      s = topLen + arc + rightLen + rc * atan(dy, max(0.0001, dx));
    } else if (p.x < 0.0 && p.y >= 0.0) {
      s = 2.0 * topLen + 2.0 * arc + rightLen + rc * atan(dx, max(0.0001, dy));
    } else {
      s = 2.0 * topLen + 3.0 * arc + 2.0 * rightLen + rc * atan(dy, max(0.0001, dx));
    }
  } else if (ax - sx > ay - sy) {
    float cy = clamp(p.y, -sy, sy);
    if (p.x >= 0.0) {
      s = topLen + arc + (cy + sy);
    } else {
      s = 2.0 * topLen + 3.0 * arc + rightLen + (sy - cy);
    }
  } else {
    float cx = clamp(p.x, -sx, sx);
    if (p.y < 0.0) {
      s = sx + cx;
    } else {
      s = topLen + 2.0 * arc + rightLen + (sx - cx);
    }
  }

  return fract(s / total);
}

float composerBleedFade(float outD, float bleed) {
  float fadeStart = min(bleed * 0.22, 4.0);
  float fadeEnd = min(bleed * 0.60, 10.8);
  return 1.0 - smoothstep(fadeStart, max(fadeStart + 0.5, fadeEnd), max(0.0, outD));
}
`;

export const SKSL_OPTICAL_HELPERS = `
float softEnergy(float x) {
  return 1.0 - exp(-max(0.0, x));
}

float voiceEdgeFade(float2 uv, float2 res) {
  float edgeW = mix(0.14, 0.045, smoothstep(180.0, 300.0, res.x));
  return smoothstep(0.0, edgeW, uv.x) * (1.0 - smoothstep(1.0 - edgeW, 1.0, uv.x));
}

float voiceStageVerticalFade(float y) {
  float vTop = smoothstep(0.0, 0.18, y);
  float vBot = 1.0 - smoothstep(0.64, 0.99, y);
  return vTop * vTop * vBot * vBot;
}

float voiceBackdropVerticalFade(float y) {
  float topF = smoothstep(0.0, 0.32, y);
  return topF * (0.35 + 0.65 * topF);
}

float periodicCircleFlare(float2 dir, float radial, float t) {
  float w1 = sin(dir.x * 2.1 + dir.y * 1.4 + t * 0.85) * cos(dir.y * 1.7 - radial * 1.4 - t * 0.65);
  float w2 = cos(dir.x * 3.2 - dir.y * 2.6 + radial * 1.8 - t * 1.15);
  return 0.5 + 0.32 * w1 + 0.18 * w2;
}
`;
