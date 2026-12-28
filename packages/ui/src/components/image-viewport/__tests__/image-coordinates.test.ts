import { attachmentAspectRatio, fitImage, screenPointToCanvasPoint } from '../image-coordinates';

describe('image viewport coordinates', () => {
  it('keeps landscape previews proportional and limits tall attachment frames', () => {
    expect(attachmentAspectRatio(1600, 900)).toBe(16 / 9);
    expect(attachmentAspectRatio(100, 200)).toBe(0.8);
  });

  it('fits the original image inside a different output frame without including letterbox space', () => {
    const target = fitImage(400, 600, 3 / 4);
    const image = fitImage(target.width, target.height, 2);
    expect(target).toEqual({
      width: 400,
      height: 400 / 0.75,
      left: 0,
      top: (600 - 400 / 0.75) / 2,
    });
    expect(image).toEqual({ width: 400, height: 200, left: 0, top: (target.height - 200) / 2 });
    expect(image.width / 2).toBe(200);
    expect(image.height / 2).toBe(100);
  });

  it('inverts centered zoom translation and scale back to base canvas coordinates', () => {
    expect(screenPointToCanvasPoint(120, 80, 400, 600, 1, 0, 0)).toEqual({ x: 120, y: 80 });
    expect(screenPointToCanvasPoint(120, 80, 400, 600, 0.5, 0, 0)).toEqual({ x: 120, y: 80 });

    // Container center is (200, 300). Base canvas point (160, 260) under scale=2.5, tx=50, ty=-40:
    // screenX = 200 + (160 - 200) * 2.5 + 50 = 150
    // screenY = 300 + (260 - 300) * 2.5 - 40 = 160
    expect(screenPointToCanvasPoint(150, 160, 400, 600, 2.5, 50, -40)).toEqual({
      x: 160,
      y: 260,
    });

    // Corners map cleanly when zoomed and panned.
    const topLeft = screenPointToCanvasPoint(0, 0, 400, 600, 2.5, 50, -40);
    expect(topLeft.x).toBeCloseTo(200 + (0 - 200 - 50) / 2.5, 6);
    expect(topLeft.y).toBeCloseTo(300 + (0 - 300 + 40) / 2.5, 6);

    const bottomRight = screenPointToCanvasPoint(400, 600, 400, 600, 2.5, 50, -40);
    expect(bottomRight.x).toBeCloseTo(200 + (400 - 200 - 50) / 2.5, 6);
    expect(bottomRight.y).toBeCloseTo(300 + (600 - 300 + 40) / 2.5, 6);
  });
});
