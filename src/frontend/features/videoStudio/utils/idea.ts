import type { Creation } from '@/shared/data/types/creation';
import type { BoardInput, VideoBoard } from '@/shared/data/types/videoBoard';

import type { StudioAsset } from './assets';
import {
  assetNode,
  assignInput,
  bindOutputs,
  draftVideo,
  insertNode,
  nodeOutput,
  type Position,
} from './board';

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
  let next = bindOutputs(board, receipts);
  const node = draftVideo(point);
  node.idea = idea;
  node.recipe.prompt = prompt;
  const roles = inputRoles(assets);
  assets.forEach((asset, index) => {
    let source = next.nodes.find((item) => nodeOutput(item, receipts) === asset.fileId);
    if (!source) {
      source = assetNode({ x: point.x - 300, y: point.y + 224 * index }, asset);
      next = insertNode(next, source);
    }
    node.recipe = assignInput(node.recipe, {
      fileId: asset.fileId,
      role: roles[index],
      nodeId: source.id,
    });
  });
  return insertNode(next, node);
}
