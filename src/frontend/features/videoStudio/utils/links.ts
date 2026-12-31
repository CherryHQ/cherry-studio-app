import type { Creation } from '@/shared/data/types/creation';
import {
  VideoBoardSchema,
  inputKind,
  type VideoRecipe,
  type BoardNode,
  type BoardVideo,
  type VideoBoard,
} from '@/shared/data/types/videoBoard';

import type { StudioAsset } from './assets';
import {
  assetNode,
  assignInput,
  bindOutputs,
  cloneNode,
  draftVideo,
  insertNode,
  nodeOutput,
  type InputSlot,
  type Position,
  replaceNode,
  rolesFor,
  textForDraft,
} from './board';

export function mediaForNode(
  node: BoardNode,
  receipts: ReadonlyMap<string, Creation>,
): StudioAsset | undefined {
  const fileId = nodeOutput(node, receipts);
  if (!fileId || node.kind === 'text') return;
  return node.kind === 'asset'
    ? { fileId, media: node.media, creationId: node.creationId }
    : { fileId, media: 'video', creationId: node.run?.intentId };
}

/** Build links only for explicitly assigned roles. Reusing a source never copies file bytes. */
export function placeRecipe(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
  point: Position,
  recipe: VideoRecipe,
  assets: readonly StudioAsset[] = [],
  idea?: string,
) {
  let next = bindOutputs(board, receipts);
  const inputs = recipe.inputs.map((input, index) => {
    const media = inputKind(input.role);
    const fileId = input.fileId;
    const existing = next.nodes.find((candidate) => {
      const asset = mediaForNode(candidate, receipts);
      return asset?.media === media && asset.fileId === fileId;
    });
    if (existing) return { ...input, nodeId: existing.id };
    const source = assetNode(
      { x: point.x - 300, y: point.y + 224 * index },
      assets.find((asset) => asset.fileId === fileId && asset.media === media) ?? { fileId, media },
    );
    next = insertNode(next, source);
    return { ...input, nodeId: source.id };
  });
  return insertNode(next, { ...draftVideo(point, { ...recipe, inputs }), idea });
}

/** Continuing a clip starts a fresh, unsubmitted node with exactly one explicit source. */
export function followVideo(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
  asset: StudioAsset,
  point: Position,
  mode: 'extend' | 'edit',
) {
  if (asset.media !== 'video') return;
  return placeRecipe(
    board,
    receipts,
    point,
    {
      mode,
      prompt: '',
      shots: [],
      inputs: [{ role: 'sourceVideo', fileId: asset.fileId }],
    },
    [asset],
  );
}

export function asDraft(board: VideoBoard, node: BoardVideo) {
  if (!node.run) return { board, node };
  const copy = cloneNode(board, node);
  const draft = copy.nodes.at(-1);
  if (draft?.kind !== 'video') throw new Error('Expected video draft');
  return { board: copy, node: draft };
}

export function connectNodes(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
  sourceId: string,
  destination: string | Position,
  slot?: InputSlot,
): VideoBoard | undefined {
  const source = board.nodes.find((n) => n.id === sourceId);
  if (!source || source.id === destination) return;
  const bound = bindOutputs(board, receipts);
  const target =
    typeof destination === 'string'
      ? bound.nodes.find((n) => n.id === destination)
      : draftVideo(destination);
  if (target?.kind !== 'video') return;
  const draft = asDraft(
    typeof destination === 'string' ? bound : insertNode(bound, target),
    target,
  );
  let recipe = draft.node.recipe;
  if (source.kind === 'text') {
    if (!source.text.trim() || slot) return;
    recipe = { ...recipe, textId: source.id, prompt: source.text };
  } else {
    const asset = mediaForNode(source, receipts);
    if (!asset || !slot || !rolesFor(asset.media).includes(slot.role)) return;
    const input = { fileId: asset.fileId, role: slot.role, nodeId: source.id };
    if (slot.replaceFileId) {
      const prior = recipe.inputs.find(
        (item) => item.role === slot.role && item.fileId === slot.replaceFileId,
      );
      if (!prior) return;
      recipe = { ...recipe, inputs: recipe.inputs.map((item) => (item === prior ? input : item)) };
    } else {
      recipe = assignInput(recipe, input);
    }
  }
  const result = replaceNode(draft.board, { ...draft.node, recipe });
  return VideoBoardSchema.safeParse(result).success ? result : undefined;
}

export function detachInput(board: VideoBoard, node: BoardVideo, index: 'text' | number) {
  const draft = asDraft(board, node);
  const original = draft.node.recipe;
  const recipe =
    index === 'text'
      ? { ...original, textId: undefined, prompt: textForDraft(original, board.nodes) }
      : { ...original, inputs: original.inputs.filter((_, i) => i !== index) };
  return replaceNode(draft.board, { ...draft.node, recipe });
}
