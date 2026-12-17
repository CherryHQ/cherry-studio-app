import { MAX_ANNOTATIONS, type ImageAnnotationItem } from './annotation-types';

export const MAX_ANNOTATION_HISTORY = 50;

export type AnnotationHistoryState = {
  readonly past: readonly (readonly ImageAnnotationItem[])[];
  readonly present: readonly ImageAnnotationItem[];
  readonly future: readonly (readonly ImageAnnotationItem[])[];
};

const EMPTY_ANNOTATIONS: readonly ImageAnnotationItem[] = [];

export function createAnnotationId(sequence: number): string {
  return `ann-${sequence}`;
}

export function createAnnotationHistory(
  initial: readonly ImageAnnotationItem[] = EMPTY_ANNOTATIONS,
): AnnotationHistoryState {
  return {
    past: [],
    present: initial.length === 0 ? EMPTY_ANNOTATIONS : initial.slice(0, MAX_ANNOTATIONS),
    future: [],
  };
}

function commitPresent(
  history: AnnotationHistoryState,
  nextPresent: readonly ImageAnnotationItem[],
): AnnotationHistoryState {
  if (nextPresent === history.present) return history;
  const boundedPast =
    history.past.length >= MAX_ANNOTATION_HISTORY
      ? history.past.slice(history.past.length - MAX_ANNOTATION_HISTORY + 1)
      : history.past;
  return {
    past: [...boundedPast, history.present],
    present: nextPresent,
    future: [],
  };
}

export function pushAnnotation(
  history: AnnotationHistoryState,
  item: ImageAnnotationItem,
): AnnotationHistoryState {
  if (history.present.length >= MAX_ANNOTATIONS) return history;
  return commitPresent(history, [...history.present, item]);
}

export function updateAnnotation(
  history: AnnotationHistoryState,
  id: string,
  updater: (current: ImageAnnotationItem) => ImageAnnotationItem,
): AnnotationHistoryState {
  let changed = false;
  const nextPresent = history.present.map((item) => {
    if (item.id !== id) return item;
    const updated = updater(item);
    if (updated !== item) changed = true;
    return updated;
  });
  return changed ? commitPresent(history, nextPresent) : history;
}

export function removeAnnotation(
  history: AnnotationHistoryState,
  id: string,
): AnnotationHistoryState {
  const nextPresent = history.present.filter((item) => item.id !== id);
  if (nextPresent.length === history.present.length) return history;
  return commitPresent(history, nextPresent.length === 0 ? EMPTY_ANNOTATIONS : nextPresent);
}

export function clearAnnotations(history: AnnotationHistoryState): AnnotationHistoryState {
  if (history.present.length === 0) return history;
  return commitPresent(history, EMPTY_ANNOTATIONS);
}

export function transformAnnotations(
  history: AnnotationHistoryState,
  transform: (items: readonly ImageAnnotationItem[]) => readonly ImageAnnotationItem[],
): AnnotationHistoryState {
  if (history.present.length === 0) return history;
  const nextPresent = transform(history.present);
  return nextPresent === history.present ? history : commitPresent(history, nextPresent);
}

export function undoAnnotation(history: AnnotationHistoryState): AnnotationHistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoAnnotation(history: AnnotationHistoryState): AnnotationHistoryState {
  if (history.future.length === 0) return history;
  const [next, ...restFuture] = history.future;
  return {
    past: [...history.past, history.present],
    present: next,
    future: restFuture,
  };
}

export function canUndoAnnotation(history: AnnotationHistoryState): boolean {
  return history.past.length > 0;
}

export function canRedoAnnotation(history: AnnotationHistoryState): boolean {
  return history.future.length > 0;
}

export function hasAnnotations(history: AnnotationHistoryState): boolean {
  return history.present.length > 0;
}
