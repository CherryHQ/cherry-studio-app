import { removeSolidBackdropRgba } from '../cutoutBackdrop';

function createBuffer(
  width: number,
  height: number,
  fill: readonly [number, number, number, number],
): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    buf[i * 4] = fill[0];
    buf[i * 4 + 1] = fill[1];
    buf[i * 4 + 2] = fill[2];
    buf[i * 4 + 3] = fill[3];
  }
  return buf;
}

function setPixel(
  buf: Uint8Array,
  width: number,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
): void {
  const i = (y * width + x) * 4;
  buf[i] = color[0];
  buf[i + 1] = color[1];
  buf[i + 2] = color[2];
  buf[i + 3] = color[3];
}

function alphaAt(buf: Uint8Array, width: number, x: number, y: number): number {
  return buf[(y * width + x) * 4 + 3] ?? 0;
}

describe('removeSolidBackdropRgba', () => {
  it('removes a solid white backdrop while preserving interior white pixels inside a closed outline', () => {
    const size = 16;
    const rgba = createBuffer(size, size, [255, 255, 255, 255]);

    // Closed dark border representing character outline from (4,4) to (11,11).
    for (let y = 4; y <= 11; y += 1) {
      for (let x = 4; x <= 11; x += 1) {
        const isEdge = x === 4 || x === 11 || y === 4 || y === 11;
        setPixel(rgba, size, x, y, isEdge ? [20, 24, 30, 255] : [255, 255, 255, 255]);
      }
    }

    const result = removeSolidBackdropRgba(rgba, size, size);
    expect(result.applied).toBe(true);
    expect(result.borderUniformityRatio).toBe(1);
    expect(alphaAt(result.rgba, size, 0, 0)).toBe(0);
    expect(alphaAt(result.rgba, size, 15, 15)).toBe(0);
    expect(alphaAt(result.rgba, size, 4, 4)).toBe(255);
    // White eye/highlight inside the closed silhouette stays completely opaque.
    expect(alphaAt(result.rgba, size, 7, 7)).toBe(255);
  });

  it('skips cutout on noisy multi-colored borders unless force is true', () => {
    const size = 12;
    const rgba = createBuffer(size, size, [240, 240, 240, 255]);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const isBorder = x < 2 || x >= size - 2 || y < 2 || y >= size - 2;
        if (isBorder) {
          const band = (x + y) % 3;
          setPixel(
            rgba,
            size,
            x,
            y,
            band === 0 ? [255, 0, 0, 255] : band === 1 ? [0, 255, 0, 255] : [0, 0, 255, 255],
          );
        }
      }
    }

    const autoResult = removeSolidBackdropRgba(rgba, size, size, { force: false });
    expect(autoResult.applied).toBe(false);
    expect(autoResult.borderUniformityRatio).toBeLessThan(0.72);

    const forcedResult = removeSolidBackdropRgba(rgba, size, size, { force: true });
    expect(forcedResult.applied).toBe(true);
  });

  it('feathers anti-aliased edge pixels smoothly without throwing on tiny buffers', () => {
    const size = 10;
    const rgba = createBuffer(size, size, [255, 255, 255, 255]);

    for (let y = 3; y <= 6; y += 1) {
      for (let x = 3; x <= 6; x += 1) {
        setPixel(rgba, size, x, y, [30, 30, 30, 255]);
      }
    }
    // Transition pixel near the backdrop color adjacent to the outer flood-fill region.
    setPixel(rgba, size, 3, 3, [215, 215, 215, 255]);

    const result = removeSolidBackdropRgba(rgba, size, size, { tolerance: 38, feather: 40 });
    expect(result.applied).toBe(true);
    const edgeAlpha = alphaAt(result.rgba, size, 3, 3);
    expect(edgeAlpha).toBeGreaterThan(0);
    expect(edgeAlpha).toBeLessThan(255);

    // Tiny 1x1 buffer should not throw.
    const tiny = createBuffer(1, 1, [255, 255, 255, 255]);
    expect(() => removeSolidBackdropRgba(tiny, 1, 1)).not.toThrow();
  });
});
