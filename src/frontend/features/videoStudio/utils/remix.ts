import type { Creation } from '@/shared/data/types/creation';
import type { VideoInput } from '@/shared/data/types/video';

import { assignInput } from './board';
import { recipeFromReceipt } from './submission';

function group(role: VideoInput['role']) {
  switch (role) {
    case 'firstFrame':
    case 'lastFrame':
      return 'frames';
    case 'referenceImage':
    case 'referenceAudio':
      return 'reference';
    case 'sourceVideo':
      return 'source';
  }
}

/** Removing a selection is always possible. Claiming a filled slot requires an explicit release. */
export function toggleReceiptInput(selected: readonly VideoInput[], input: VideoInput) {
  const { fileId, role } = input;
  const match = selected.find((value) => value.role === role && value.fileId === fileId);
  if (match) return selected.filter((item) => item !== match);
  if (selected.some((item) => group(item.role) !== group(role))) return;
  if (role !== 'referenceImage' && selected.some((item) => item.role === role)) return;
  return [...selected, input];
}

export function remixRecipe(receipt: Creation, selected: readonly VideoInput[]) {
  if (selected.some((item) => !receipt.files.input.includes(item.fileId))) return;
  return selected.reduce(assignInput, recipeFromReceipt(receipt));
}
