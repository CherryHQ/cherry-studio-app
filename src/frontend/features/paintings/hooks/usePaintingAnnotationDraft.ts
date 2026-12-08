import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useComposerActions,
  useComposerDraftSelector,
  useComposerIsSubmitting,
} from '@/frontend/components/Composer';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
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

function savedSelection(current: AnnotationState, draft: string): AnnotationState {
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

/**
 * Positional notes on the focused image. The composer has one text field, so
 * selecting an annotation swaps the field to that note's text and selecting
 * "whole image" swaps it back; typing always belongs to the current selection.
 * Changing the focused image saves the selected note and returns the field to
 * the whole-image request.
 */
export function usePaintingAnnotationDraft(imageKey: string | null) {
  const { t } = useTranslation();
  const isSubmitting = useComposerIsSubmitting();
  const { getState, setDraft } = useComposerActions();
  const [annotationDraft] = useState(() =>
    createComposerValue<AnnotationState>({
      byImage: {},
      generalDraft: getState().draft,
      imageKey,
      selectedId: null,
    }),
  );
  const state = useSyncExternalStore(
    annotationDraft.subscribe,
    annotationDraft.get,
    annotationDraft.get,
  );

  useLayoutEffect(() => {
    const current = annotationDraft.get();
    // ComposerSurface restores a failed submission before releasing isSubmitting.
    if (current.imageKey === imageKey || isSubmitting) return;
    const saved = savedSelection(current, getState().draft);
    annotationDraft.set({ ...saved, imageKey, selectedId: null });
    if (current.selectedId !== null) setDraft(saved.generalDraft);
  }, [annotationDraft, getState, imageKey, isSubmitting, setDraft]);

  const selectedId = state.imageKey === imageKey ? state.selectedId : null;
  // Subscribe to live draft only while an annotation pin is selected so general prompt typing never re-renders.
  const selectedDraft = useComposerDraftSelector((draft) => (selectedId !== null ? draft : null));
  const storedAnnotations = (imageKey && state.byImage[imageKey]) || noAnnotations;
  const annotations =
    selectedId !== null
      ? withSelectedText(storedAnnotations, selectedId, selectedDraft ?? '')
      : storedAnnotations;

  function update(next: readonly PaintingAnnotation[], current: AnnotationState) {
    if (!current.imageKey) return current;
    return { ...current, byImage: { ...current.byImage, [current.imageKey]: next } };
  }

  return {
    annotations,
    isSubmitting,
    selectedId,
    addAnnotation(x: number, y: number) {
      if (isSubmitting || !imageKey || state.imageKey !== imageKey) return;
      const saved = savedSelection(state, getState().draft);
      const existing = saved.byImage[imageKey] ?? noAnnotations;
      const id = existing.reduce((highest, item) => Math.max(highest, item.id), 0) + 1;
      annotationDraft.set({
        ...update([...existing, { id, text: '', x, y }], saved),
        selectedId: id,
      });
      setDraft('');
    },
    selectAnnotation(id: number | null) {
      if (isSubmitting || state.imageKey !== imageKey || id === selectedId) return;
      const saved = savedSelection(state, getState().draft);
      annotationDraft.set({ ...saved, selectedId: id });
      const current = (imageKey && saved.byImage[imageKey]) || noAnnotations;
      setDraft(
        id === null ? saved.generalDraft : (current.find((item) => item.id === id)?.text ?? ''),
      );
    },
    removeAnnotation(id: number) {
      if (isSubmitting || !imageKey || state.imageKey !== imageKey) return;
      const saved = savedSelection(state, getState().draft);
      const remaining = (saved.byImage[imageKey] ?? noAnnotations).filter(
        (annotation) => annotation.id !== id,
      );
      const wasSelected = selectedId === id;
      annotationDraft.set({
        ...update(remaining, saved),
        selectedId: wasSelected ? null : selectedId,
      });
      if (wasSelected) setDraft(saved.generalDraft);
    },
    /**
     * Freezes the request for submission: the model receives positional
     * instructions, the board shows the human brief.
     */
    preparePrompt(text: string) {
      const notes = withSelectedText(storedAnnotations, selectedId, text);
      return preparePaintingAnnotationPrompts(
        t,
        selectedId === null ? text : state.generalDraft,
        notes,
      );
    },
    /** Captures unsent positional annotations alongside the whole-image prompt before submission. */
    getSnapshot(text: string): CreationAnnotationSnapshot | undefined {
      const notes = withSelectedText(storedAnnotations, selectedId, text);
      if (!notes.some((annotation) => annotation.text.trim().length > 0)) {
        return undefined;
      }
      return {
        generalDraft: selectedId === null ? text : state.generalDraft,
        items: notes.map(({ id, text: itemText, x, y }) => ({ id, text: itemText, x, y })),
      };
    },
    /** Restores saved annotations and whole-image draft onto an image after cancellation. */
    restoreSnapshot(targetImageKey: string, snapshot: CreationAnnotationSnapshot) {
      const current = annotationDraft.get();
      annotationDraft.set({
        ...current,
        byImage: { ...current.byImage, [targetImageKey]: snapshot.items },
        generalDraft: snapshot.generalDraft,
        selectedId: current.imageKey === targetImageKey ? null : current.selectedId,
      });
      setDraft((currentDraft) => (currentDraft.trim() ? currentDraft : snapshot.generalDraft));
    },
    /** A sent request consumes the image's notes; a rejected one keeps them. */
    clearSubmitted(submittedKey: string) {
      const current = annotationDraft.get();
      const byImage = { ...current.byImage };
      delete byImage[submittedKey];
      annotationDraft.set({
        ...current,
        byImage,
        generalDraft: '',
        selectedId: current.imageKey === submittedKey ? null : current.selectedId,
      });
    },
  };
}
