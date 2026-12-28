import { fitImage, fitImageViewport, screenPointToCanvasPoint } from '../image-coordinates';

describe('image viewport coordinates', () => {
  it('fits the same base image between the header and dock as keyboard space changes', () => {
    const image = fitImage(402, 874, 3 / 2);
    expect(fitImageViewport(874, image, 0)).toEqual({
      height: 874,
      imageHeight: 268,
      imageWidth: 402,
      scale: 1,
    });
    expect(fitImageViewport(874, image, 623)).toEqual({
      height: 251,
      imageHeight: 251,
      imageWidth: 376.5,
      scale: 251 / 268,
    });
    expect(fitImageViewport(874, image, 787)).toEqual({
      height: 87,
      imageHeight: 87,
      imageWidth: 130.5,
      scale: 87 / 268,
    });
    expect(fitImageViewport(874, image, 900)).toEqual({
      height: 0,
      imageHeight: 0,
      imageWidth: 0,
      scale: 0,
    });
    expect(fitImageViewport(0, { height: 0, width: 0 }, 0)).toEqual({
      height: 0,
      imageHeight: 0,
      imageWidth: 0,
      scale: 0,
    });
  });

  it('maps touches back to the same image point under keyboard fit and user zoom', () => {
    const fit = 87 / 268;
    for (const zoom of [1, 2.5]) {
      const point = screenPointToCanvasPoint(
        201 + 50 * fit * zoom + 10,
        437 - 100 * fit * zoom - 15,
        402,
        874,
        zoom,
        10,
        -15,
        fit,
      );
      expect(point.x).toBeCloseTo(251);
      expect(point.y).toBeCloseTo(337);
    }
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
