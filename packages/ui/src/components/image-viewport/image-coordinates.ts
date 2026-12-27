/** Cap the height of tall previews while keeping the full image visible. */
export function attachmentAspectRatio(width: number, height: number) {
  return Math.max(width / height, 0.8);
}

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
): { x: number; y: number } {
  const centerX = width / 2;
  const centerY = height / 2;
  const safeScale = Math.max(1, scale);
  return {
    x: centerX + (x - centerX - translateX) / safeScale,
    y: centerY + (y - centerY - translateY) / safeScale,
  };
}
