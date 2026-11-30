import { imageCropPreviewTransform } from '../image-crop-preview-transform';

test.each([
  { name: 'unmodified', matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 2 },
  { name: 'rotated', matrix: [0, -1, 60, 1, 0, 0, 0, 0, 1], scale: 0.5 },
  { name: 'perspective', matrix: [0.8, -0.4, 37, 0.3, 0.9, 16, 0.004, -0.002, 1], scale: 0.75 },
])(
  'projects $name preview points to the same position as the pixel editor',
  ({ matrix, scale }) => {
    const transform = imageCropPreviewTransform(matrix, scale);
    const [a, b, tx, c, d, ty, perspectiveX, perspectiveY, w] = matrix;

    for (const [x, y] of [
      [0, 0],
      [120, 0],
      [0, 60],
      [120, 60],
      [28, 14],
    ]) {
      const viewX = x * scale;
      const viewY = y * scale;
      const viewW = transform[3] * viewX + transform[7] * viewY + transform[15];
      const pixelW = perspectiveX * x + perspectiveY * y + w;

      expect((transform[0] * viewX + transform[4] * viewY + transform[12]) / viewW).toBeCloseTo(
        ((a * x + b * y + tx) / pixelW) * scale,
      );
      expect((transform[1] * viewX + transform[5] * viewY + transform[13]) / viewW).toBeCloseTo(
        ((c * x + d * y + ty) / pixelW) * scale,
      );
    }
  },
);
