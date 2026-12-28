/** Fit geometry is shared by the visible reference and the annotation hit target. */
export function fitImage(width: number, height: number, aspectRatio: number) {
  const fittedWidth = Math.min(width, height * aspectRatio);
  const fittedHeight = fittedWidth / aspectRatio;
  return {
    height: fittedHeight,
    left: (width - fittedWidth) / 2,
    top: (height - fittedHeight) / 2,
    width: fittedWidth,
  };
}

/** Keep the base image and gestures in the original frame as the space around them changes. */
export function fitImageViewport(
  height: number,
  image: { height: number; width: number },
  inset: number,
) {
  'worklet';
  const available = Math.max(0, height - inset);
  const scale = image.height > 0 ? Math.min(1, available / image.height) : 0;
  return {
    height: available,
    imageHeight: image.height * scale,
    imageWidth: image.width * scale,
    scale,
  };
}

/**
 * Maps a point on the unscaled focus container back to base canvas coordinates
 * under Reanimated's centered `{ translateX, translateY, scale }` transform so
 * annotation taps and long presses stay accurate when zoomed.
 */
export function screenPointToCanvasPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  scale: number,
  translateX: number,
  translateY: number,
  fitScale = 1,
): { x: number; y: number } {
  const centerX = width / 2;
  const centerY = height / 2;
  const safeScale = Math.max(1, scale) * fitScale;
  return {
    x: centerX + (x - centerX - translateX) / safeScale,
    y: centerY + (y - centerY - translateY) / safeScale,
  };
}
