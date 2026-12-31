import type { Creation } from '@/shared/data/types/creation';
import type { BoardInput, VideoBoard, VideoRecipe } from '@/shared/data/types/videoBoard';

import type { StudioAsset } from './assets';
import { assignInput } from './board';
import { placeRecipe } from './links';

export function addReference(files: StudioAsset[], asset: StudioAsset) {
  if (files.some((item) => item.fileId === asset.fileId)) return files;
  // A generation draft has one source video and one sound reference.
  return [...files.filter((item) => asset.media === 'image' || item.media !== asset.media), asset];
}

function inputRoles(assets: readonly StudioAsset[]): BoardInput['role'][] {
  const images = assets.filter((item) => item.media === 'image');
  const reference = images.length > 2 || assets.some((item) => item.media === 'audio');
  return assets.map((item) => {
    if (item.media === 'video') return 'sourceVideo';
    if (item.media === 'audio') return 'referenceAudio';
    if (reference) return 'referenceImage';
    return item === images[0] ? 'firstFrame' : 'lastFrame';
  });
}

export function placeIdea(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
  point: Position,
  assets: readonly StudioAsset[],
  idea: string,
  prompt: string,
) {
  const roles = inputRoles(assets);
  const recipe = assets.reduce<VideoRecipe>(
    (draft, asset, index) => assignInput(draft, { fileId: asset.fileId, role: roles[index] }),
    { mode: 't2v', prompt, shots: [], inputs: [] },
  );
  return placeRecipe(board, receipts, point, recipe, assets, idea);
}
