import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useComposerActions, useComposerState } from '@/frontend/components/Composer';
import type { CreationAnnotationSnapshot } from '@/shared/data/types/painting';

import {
  preparePaintingAnnotationPrompts,
  type PaintingAnnotation,
} from '../utils/paintingAnnotations';

type AnnotationState = {
  /** Unsent annotations per image, so switching images and back keeps them. */
  byImage: Readonly<Record<string, readonly PaintingAnnotation[]>>;
  /** The whole-image request, kept aside while the composer edits an annotation. */
  generalDraft: string;
  imageKey: string | null;
  selectedId: number | null;
};

const noAnnotations: readonly PaintingAnnotation[] = [];

function withSelectedText(
  annotations: readonly PaintingAnnotation[],
  selectedId: number | null,
  text: string,
): readonly PaintingAnnotation[] {
  if (selectedId === null) return annotations;
  let changed = false;
  const next = annotations.map((annotation) => {
    if (annotation.id !== selectedId || annotation.text === text) return annotation;
    changed = true;
    return { ...annotation, text };
  });
  return changed ? next : annotations;
}

/**
 * Positional notes on the focused image. The composer has one text field, so
 * selecting an annotation swaps the field to that note's text and selecting
 * "whole image" swaps it back; typing always belongs to the current selection.
 * Changing the focused image saves the selected note and returns the field to
 * the whole-image request.
 */
export function usePaintingAnnotationDraft(imageKey: string | null) {
  const { t } = useTranslation();
  const { draft, isSubmitting } = useComposerState();
  const { setDraft } = useComposerActions();
  const [state, setState] = useState<AnnotationState>(() => ({
    byImage: {},
    generalDraft: draft,
    imageKey,
    selectedId: null,
  }));

  function savedSelection(current: AnnotationState): AnnotationState {
    if (current.selectedId === null || current.imageKey === null) {
      return { ...current, generalDraft: draft };
    }
    const currentAnnotations = current.byImage[current.imageKey] ?? noAnnotations;
    return {
      ...current,
      byImage: {
        ...current.byImage,
        [current.imageKey]: withSelectedText(currentAnnotations, current.selectedId, draft),
      },
    };
  }

  // Render-phase adjustment: the guard makes it converge in one extra pass.
  if (state.imageKey !== imageKey) {
    const saved = savedSelection(state);
    if (state.selectedId !== null) setDraft(saved.generalDraft);
    setState({ ...saved, imageKey, selectedId: null });
  }

  const storedAnnotations = (imageKey && state.byImage[imageKey]) || noAnnotations;
  const annotations =
    state.imageKey === imageKey
      ? withSelectedText(storedAnnotations, state.selectedId, draft)
      : storedAnnotations;

  function update(next: readonly PaintingAnnotation[], current: AnnotationState) {
    if (!current.imageKey) return current;
    return { ...current, byImage: { ...current.byImage, [current.imageKey]: next } };
  }

  return {
    annotations,
    isSubmitting,
    selectedId: state.selectedId,
    addAnnotation(x: number, y: number) {
      if (isSubmitting || !imageKey) return;
      const saved = savedSelection(state);
      const existing = saved.byImage[imageKey] ?? noAnnotations;
      const id = existing.reduce((highest, item) => Math.max(highest, item.id), 0) + 1;
      setState({ ...update([...existing, { id, text: '', x, y }], saved), selectedId: id });
      setDraft('');
    },
    selectAnnotation(id: number | null) {
      if (isSubmitting || id === state.selectedId) return;
      const saved = savedSelection(state);
      setState({ ...saved, selectedId: id });
      const current = (imageKey && saved.byImage[imageKey]) || noAnnotations;
      setDraft(
        id === null ? saved.generalDraft : (current.find((item) => item.id === id)?.text ?? ''),
      );
    },
    removeAnnotation(id: number) {
      if (isSubmitting) return;
      const saved = savedSelection(state);
      const existing = (saved.imageKey && saved.byImage[saved.imageKey]) || noAnnotations;
      const remaining = existing.filter((annotation) => annotation.id !== id);
      const wasSelected = state.selectedId === id;
      setState({
        ...update(remaining, saved),
        selectedId: wasSelected ? null : state.selectedId,
      });
      if (wasSelected) setDraft(saved.generalDraft);
    },
    /**
     * Freezes the request for submission: the model receives positional
     * instructions, the board shows the human brief.
     */
    preparePrompt(text: string) {
      const notes = withSelectedText(storedAnnotations, state.selectedId, text);
      return preparePaintingAnnotationPrompts(
        t,
        state.selectedId === null ? text : state.generalDraft,
        notes,
      );
    },
    /** Captures unsent positional annotations alongside the whole-image prompt before submission. */
    getSnapshot(text: string): CreationAnnotationSnapshot | undefined {
      const notes = withSelectedText(storedAnnotations, state.selectedId, text);
      if (!notes.some((annotation) => annotation.text.trim().length > 0)) {
        return undefined;
      }
      return {
        generalDraft: state.selectedId === null ? text : state.generalDraft,
        items: notes.map(({ id, text: itemText, x, y }) => ({ id, text: itemText, x, y })),
      };
    },
    /** Restores saved annotations and whole-image draft onto an image after cancellation. */
    restoreSnapshot(targetImageKey: string, snapshot: CreationAnnotationSnapshot) {
      setState((current) => ({
        ...current,
        byImage: { ...current.byImage, [targetImageKey]: snapshot.items },
        generalDraft: snapshot.generalDraft,
        selectedId: current.imageKey === targetImageKey ? null : current.selectedId,
      }));
      setDraft((current) => (current.trim() ? current : snapshot.generalDraft));
    },
    /** A sent request consumes the image's notes; a rejected one keeps them. */
    clearSubmitted(submittedKey: string) {
      setState((current) => {
        const byImage = { ...current.byImage };
        delete byImage[submittedKey];
        return {
          ...current,
          byImage,
          generalDraft: '',
          selectedId: current.imageKey === submittedKey ? null : current.selectedId,
        };
      });
    },
  };
}
