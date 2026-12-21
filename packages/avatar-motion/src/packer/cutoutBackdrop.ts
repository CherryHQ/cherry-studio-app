export const DEFAULT_BACKDROP_TOLERANCE = 38;
export const MIN_BACKDROP_TOLERANCE = 10;
export const MAX_BACKDROP_TOLERANCE = 95;
export const DEFAULT_BACKDROP_FEATHER = 26;

export type AvatarBackgroundRemovalMode = 'auto' | 'solid_backdrop' | 'none';
export type AvatarCutoutMethod = 'native_alpha' | 'skia_backdrop' | 'fallback_circle';

export type BackdropCutoutResult = {
  applied: boolean;
  rgba: Uint8Array;
  backdropColor: readonly [number, number, number];
  borderUniformityRatio: number;
};

const BORDER_RING_PX = 2;
const MIN_BORDER_UNIFORMITY = 0.72;
const UNIFORMITY_TOLERANCE_SCALE = 1.15;
const FEATHER_PASSES = 2;

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function rgbDistance(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Pure RGBA solid-backdrop remover using outer-border histogram estimation,
 * 4-neighbor BFS flood-fill (preserving interior highlights matching the backdrop),
 * soft edge feathering with color decontamination, and isolated-speckle cleanup.
 */
export function removeSolidBackdropRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  options: {
    tolerance?: number;
    feather?: number;
    force?: boolean;
  } = {},
): BackdropCutoutResult {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new Error('Invalid RGBA buffer dimensions for backdrop cutout.');
  }

  const tolerance = Math.max(
    MIN_BACKDROP_TOLERANCE,
    Math.min(MAX_BACKDROP_TOLERANCE, options.tolerance ?? DEFAULT_BACKDROP_TOLERANCE),
  );
  const feather = Math.max(0, options.feather ?? DEFAULT_BACKDROP_FEATHER);
  const force = options.force ?? false;

  // Quantized 5-bit/channel histogram (32^3 = 32768 buckets) over the outer 2px opaque border ring.
  const bucketCounts = new Int32Array(32768);
  const bucketSumR = new Int32Array(32768);
  const bucketSumG = new Int32Array(32768);
  const bucketSumB = new Int32Array(32768);

  let dominantBucket = 0;
  let dominantCount = 0;
  let opaqueBorderCount = 0;

  for (let y = 0; y < height; y += 1) {
    const isBorderY = y < BORDER_RING_PX || y >= height - BORDER_RING_PX;
    for (let x = 0; x < width; x += 1) {
      if (!isBorderY && x >= BORDER_RING_PX && x < width - BORDER_RING_PX) continue;
      const offset = (y * width + x) * 4;
      const a = rgba[offset + 3] ?? 0;
      if (a <= 20) continue;

      const r = rgba[offset] ?? 0;
      const g = rgba[offset + 1] ?? 0;
      const b = rgba[offset + 2] ?? 0;
      const bucket = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const nextCount = (bucketCounts[bucket] ?? 0) + 1;
      bucketCounts[bucket] = nextCount;
      bucketSumR[bucket] = (bucketSumR[bucket] ?? 0) + r;
      bucketSumG[bucket] = (bucketSumG[bucket] ?? 0) + g;
      bucketSumB[bucket] = (bucketSumB[bucket] ?? 0) + b;
      opaqueBorderCount += 1;

      if (nextCount > dominantCount) {
        dominantCount = nextCount;
        dominantBucket = bucket;
      }
    }
  }

  if (opaqueBorderCount === 0 || dominantCount === 0) {
    return {
      applied: false,
      rgba,
      backdropColor: [255, 255, 255],
      borderUniformityRatio: 0,
    };
  }

  const bgR = Math.round((bucketSumR[dominantBucket] ?? 0) / dominantCount);
  const bgG = Math.round((bucketSumG[dominantBucket] ?? 0) / dominantCount);
  const bgB = Math.round((bucketSumB[dominantBucket] ?? 0) / dominantCount);
  const backdropColor: readonly [number, number, number] = [bgR, bgG, bgB];

  const uniformityLimit = tolerance * UNIFORMITY_TOLERANCE_SCALE;
  let uniformBorderCount = 0;
  for (let y = 0; y < height; y += 1) {
    const isBorderY = y < BORDER_RING_PX || y >= height - BORDER_RING_PX;
    for (let x = 0; x < width; x += 1) {
      if (!isBorderY && x >= BORDER_RING_PX && x < width - BORDER_RING_PX) continue;
      const offset = (y * width + x) * 4;
      if ((rgba[offset + 3] ?? 0) <= 20) continue;
      const dist = rgbDistance(
        rgba[offset] ?? 0,
        rgba[offset + 1] ?? 0,
        rgba[offset + 2] ?? 0,
        bgR,
        bgG,
        bgB,
      );
      if (dist <= uniformityLimit) {
        uniformBorderCount += 1;
      }
    }
  }

  const borderUniformityRatio = uniformBorderCount / opaqueBorderCount;
  if (!force && borderUniformityRatio < MIN_BORDER_UNIFORMITY) {
    return {
      applied: false,
      rgba,
      backdropColor,
      borderUniformityRatio,
    };
  }

  const totalPixels = width * height;
  const out = new Uint8Array(rgba);
  const bgMask = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x;
    if (bgMask[idx] === 1) return;
    const offset = idx * 4;
    const a = out[offset + 3] ?? 0;
    if (a <= 20) {
      bgMask[idx] = 1;
      out[offset + 3] = 0;
      queue[tail] = idx;
      tail += 1;
      return;
    }
    const dist = rgbDistance(
      out[offset] ?? 0,
      out[offset + 1] ?? 0,
      out[offset + 2] ?? 0,
      bgR,
      bgG,
      bgB,
    );
    if (dist <= tolerance) {
      bgMask[idx] = 1;
      out[offset + 3] = 0;
      queue[tail] = idx;
      tail += 1;
    }
  };

  for (let x = 0; x < width; x += 1) {
    trySeed(x, 0);
    if (height > 1) trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    trySeed(0, y);
    if (width > 1) trySeed(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head]!;
    head += 1;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < width) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < height) trySeed(x, y + 1);
  }

  // Soft feathering + RGB color decontamination around the extracted silhouette.
  const featherOuterLimit = tolerance + feather;
  const featherInnerLimit = tolerance * 0.7;
  const featherRange = Math.max(1, feather + tolerance * 0.3);

  for (let pass = 0; pass < FEATHER_PASSES; pass += 1) {
    const touched: number[] = [];
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = rowOffset + x;
        if (bgMask[idx] === 1) continue;
        const hasBgNeighbor =
          (x > 0 && bgMask[idx - 1] === 1) ||
          (x + 1 < width && bgMask[idx + 1] === 1) ||
          (y > 0 && bgMask[idx - width] === 1) ||
          (y + 1 < height && bgMask[idx + width] === 1);
        if (!hasBgNeighbor) continue;

        const offset = idx * 4;
        const a = out[offset + 3] ?? 0;
        if (a === 0) continue;

        const r = out[offset] ?? 0;
        const g = out[offset + 1] ?? 0;
        const b = out[offset + 2] ?? 0;
        const dist = rgbDistance(r, g, b, bgR, bgG, bgB);
        if (dist >= featherOuterLimit) continue;

        const alphaRatio = Math.max(0, Math.min(1, (dist - featherInnerLimit) / featherRange));
        const nextAlpha = Math.round(a * alphaRatio);
        out[offset + 3] = nextAlpha;

        if (alphaRatio > 0) {
          const denom = Math.max(alphaRatio, 0.12);
          const inv = 1 - alphaRatio;
          out[offset] = clampByte(Math.round((r - inv * bgR) / denom));
          out[offset + 1] = clampByte(Math.round((g - inv * bgG) / denom));
          out[offset + 2] = clampByte(Math.round((b - inv * bgB) / denom));
        }

        if (nextAlpha <= 8) {
          out[offset + 3] = 0;
          touched.push(idx);
        }
      }
    }
    for (let i = 0; i < touched.length; i += 1) {
      bgMask[touched[i]!] = 1;
    }
  }

  // Single-pass isolated-speckle cleanup.
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x;
      const offset = idx * 4;
      if ((out[offset + 3] ?? 0) === 0) continue;
      const leftA = x > 0 ? (out[(idx - 1) * 4 + 3] ?? 0) : 0;
      const rightA = x + 1 < width ? (out[(idx + 1) * 4 + 3] ?? 0) : 0;
      const upA = y > 0 ? (out[(idx - width) * 4 + 3] ?? 0) : 0;
      const downA = y + 1 < height ? (out[(idx + width) * 4 + 3] ?? 0) : 0;
      if (leftA === 0 && rightA === 0 && upA === 0 && downA === 0) {
        out[offset + 3] = 0;
      }
    }
  }

  return {
    applied: true,
    rgba: out,
    backdropColor,
    borderUniformityRatio,
  };
}
