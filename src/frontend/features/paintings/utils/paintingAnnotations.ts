import type { TFunction } from 'i18next';

export type PaintingAnnotation = { id: number; x: number; y: number; text: string };

/** Fit geometry is shared by the visible reference and the annotation hit target. */
export function fitPaintingImage(width: number, height: number, aspectRatio: number) {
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

/** Coordinates describe the original image, never the viewport or a requested output frame. */
export function preparePaintingAnnotationPrompts(
  t: TFunction,
  prompt: string,
  annotations: readonly PaintingAnnotation[],
) {
  const instructions = annotations.filter((annotation) => annotation.text.trim().length > 0);
  if (instructions.length === 0) return { prompt, displayPrompt: prompt };
  const modelPrompt = [
    prompt.trim(),
    t('painting.editor.annotationGuide'),
    ...instructions.map((annotation) =>
      t('painting.editor.annotationInstruction', {
        number: annotation.id,
        x: Math.round(annotation.x * 100),
        y: Math.round(annotation.y * 100),
        instruction: annotation.text.trim(),
      }),
    ),
  ]
    .filter(Boolean)
    .join('\n');
  const displayPrompt = [
    prompt.trim(),
    ...instructions.map((annotation) =>
      t('painting.editor.annotationSummary', {
        number: annotation.id,
        instruction: annotation.text.trim(),
      }),
    ),
  ]
    .filter(Boolean)
    .join('\n');
  return { prompt: modelPrompt, displayPrompt };
}
