import type { Translate } from '@/frontend/i18n';

import { preparePaintingAnnotationPrompts } from '../paintingAnnotations';

describe('painting annotation coordinates', () => {
  it('serializes only written notes using coordinates relative to the original reference', () => {
    const t = ((key: string, values?: Record<string, unknown>) =>
      key.endsWith('annotationGuide')
        ? 'Original image coordinates'
        : key.endsWith('annotationSummary')
          ? `Note ${values?.number}: ${values?.instruction}`
          : `${values?.number}: ${values?.x}%, ${values?.y}% — ${values?.instruction}`) as unknown as Translate;
    const annotations = [
      { id: 1, x: 0.25, y: 0.4, text: ' Soften the edge ' },
      { id: 2, x: 0.5, y: 0.5, text: ' ' },
    ];
    expect(preparePaintingAnnotationPrompts(t, 'Keep the subject', annotations)).toEqual({
      prompt: 'Keep the subject\nOriginal image coordinates\n1: 25%, 40% — Soften the edge',
      displayPrompt: 'Keep the subject\nNote 1: Soften the edge',
    });
    expect(annotations[0].text).toBe(' Soften the edge ');
    expect(preparePaintingAnnotationPrompts(t, 'Keep this exact prompt', [])).toEqual({
      prompt: 'Keep this exact prompt',
      displayPrompt: 'Keep this exact prompt',
    });
  });
});
