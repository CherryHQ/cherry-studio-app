/** Maps the pixel homography to Core Animation's transform in view points. */
export function imageCropPreviewTransform(matrix: readonly number[], scale: number): number[] {
  const [a, b, translateX, c, d, translateY, perspectiveX, perspectiveY, w] = matrix;
  // Core Animation stores the matrix for row-vector multiplication. Convert the
  // pixel coordinates to view points on both sides of the same projection.
  return [
    a,
    c,
    0,
    perspectiveX / scale,
    b,
    d,
    0,
    perspectiveY / scale,
    0,
    0,
    1,
    0,
    translateX * scale,
    translateY * scale,
    0,
    w,
  ];
}
