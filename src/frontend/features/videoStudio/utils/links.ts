import type { Creation } from '@/shared/data/types/creation';
import {
  VideoBoardSchema,
  type BoardInput,
  type BoardNode,
  type BoardVideo,
  type VideoBoard,
} from '@/shared/data/types/videoBoard';

import type { StudioAsset } from './assets';
import {
  assignInput,
  bindOutputs,
  cloneNode,
  draftVideo,
  insertNode,
  nodeOutput,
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
  role?: BoardInput['role'],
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
    if (!source.text.trim() || role) return;
    recipe = { ...recipe, textId: source.id, prompt: source.text };
  } else {
    const asset = mediaForNode(source, receipts);
    if (!asset || !role || !rolesFor(asset.media).includes(role)) return;
    recipe = assignInput(recipe, { fileId: asset.fileId, role, nodeId: source.id });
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
