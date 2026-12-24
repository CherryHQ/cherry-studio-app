import type { Translate } from '@/frontend/i18n';

export type PaintingAnnotation = { id: number; x: number; y: number; text: string };

/** Coordinates describe the original image, never the viewport or a requested output frame. */
export function preparePaintingAnnotationPrompts(
  t: Translate,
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
