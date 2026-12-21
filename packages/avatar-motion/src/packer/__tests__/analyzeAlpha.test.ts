import { analyzeRgbaAlpha, computeNormalizedCellPlacement } from '../analyzeAlpha';

function makeRgba(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const offset = (y * width + x) * 4;
      buf[offset] = r;
      buf[offset + 1] = g;
      buf[offset + 2] = b;
      buf[offset + 3] = a;
    }
  }
  return buf;
}

describe('analyzeRgbaAlpha & computeNormalizedCellPlacement', () => {
  it('detects clean transparency and aligns horizontally shifted characters onto the same baseline', () => {
    const leftShifted = makeRgba(64, 64, (x, y) =>
      x >= 10 && x <= 30 && y >= 14 && y <= 50 ? [240, 120, 80, 255] : [0, 0, 0, 0],
    );
    const rightShifted = makeRgba(64, 64, (x, y) =>
      x >= 32 && x <= 52 && y >= 8 && y <= 44 ? [240, 120, 80, 255] : [0, 0, 0, 0],
    );

    const a1 = analyzeRgbaAlpha(leftShifted, 64, 64);
    const a2 = analyzeRgbaAlpha(rightShifted, 64, 64);

    expect(a1.hasTransparency).toBe(true);
    expect(a1.isEmpty).toBe(false);
    expect(a2.hasTransparency).toBe(true);
    expect(a2.isEmpty).toBe(false);

    const p1 = computeNormalizedCellPlacement(a1, 256, 256, 256);
    const p2 = computeNormalizedCellPlacement(a2, 256, 256, 256);

    // Both characters land at the exact same destination center and baseline despite different source shifts.
    expect(p1.dst.x + p1.dst.width / 2).toBeCloseTo(p2.dst.x + p2.dst.width / 2, 1);
    expect(p1.dst.y + p1.dst.height).toBeCloseTo(p2.dst.y + p2.dst.height, 1);
  });

  it('flags opaque backgrounds and falls back to centered square placement', () => {
    const opaque = makeRgba(32, 32, () => [255, 255, 255, 255]);
    const analysis = analyzeRgbaAlpha(opaque, 32, 32);

    expect(analysis.hasTransparency).toBe(false);
    expect(analysis.borderOpaqueRatio).toBe(1);

    const placement = computeNormalizedCellPlacement(analysis, 512, 512, 256);
    expect(placement.dst).toEqual({ x: 0, y: 0, width: 256, height: 256 });
  });

  it('flags fully transparent images as empty', () => {
    const empty = makeRgba(32, 32, () => [0, 0, 0, 0]);
    const analysis = analyzeRgbaAlpha(empty, 32, 32);
    expect(analysis.isEmpty).toBe(true);
  });
});
