import { v7 as uuid } from 'uuid';

import type { Creation } from '@/shared/data/types/creation';
import type { VideoInput, VideoRequest } from '@/shared/data/types/video';
import {
  inputKind,
  type BoardAsset,
  type BoardInput,
  type BoardNode,
  type BoardVideo,
  type VideoBoard,
  type VideoRecipe,
} from '@/shared/data/types/videoBoard';
import { reorderLocally } from '@/shared/utils/reorder';

export type Position = { x: number; y: number };

export function emptyBoard(title: string): VideoBoard {
  return { version: 1, title, nodes: [], focus: null, sequence: [] };
}

export function draftVideo(
  point: Position,
  recipe: VideoRecipe = { prompt: '', inputs: [], mode: 't2v', shots: [] },
): BoardVideo {
  const id = uuid();
  return { x: point.x, y: point.y, id, kind: 'video', recipe, seriesId: id };
}

export function assetNode(
  point: Position,
  asset: Pick<BoardAsset, 'fileId' | 'media' | 'creationId'>,
): BoardAsset {
  return {
    id: uuid(),
    x: point.x,
    y: point.y,
    kind: 'asset',
    media: asset.media,
    fileId: asset.fileId,
    creationId: asset.creationId,
  };
}

export function roomForNode(nodes: readonly BoardNode[], point: Position): Position {
  let y = point.y;
  const x = point.x;
  const near = nodes.filter((node) => Math.abs(x - node.x) < 232).sort((a, b) => a.y - b.y);
  for (const other of near) if (Math.abs(other.y - y) < 208) y = other.y + 224;
  return { x, y };
}

export function insertNode(board: VideoBoard, node: BoardNode): VideoBoard {
  const placed = { ...node, ...roomForNode(board.nodes, node) };
  return { ...board, nodes: [...board.nodes, placed], focus: node.id };
}

export function replaceNode(board: VideoBoard, next: BoardNode): VideoBoard {
  return {
    ...board,
    focus: next.id,
    nodes: board.nodes.map((node) => (node.id === next.id ? next : node)),
  };
}

export function cloneNode(board: VideoBoard, node: BoardNode): VideoBoard {
  const duplicate = { ...node, id: uuid(), y: node.y + 224 };
  if (duplicate.kind === 'video') {
    if (duplicate.run && textForDraft(duplicate.recipe, board.nodes) !== duplicate.recipe.prompt)
      duplicate.recipe = { ...duplicate.recipe, textId: undefined };
    delete duplicate.run;
  }
  return insertNode(board, duplicate);
}

/** A submitted recipe freezes prompt and file membership. Removing a card only detaches
 * that presentation link. Draft recipients explicitly lose their corresponding input. */
export function removeNode(board: VideoBoard, id: string): VideoBoard {
  const nodes = board.nodes
    .filter((node) => node.id !== id)
    .map((node) => {
      if (node.kind !== 'video') return node;
      const recipe = node.recipe;
      const inputs = recipe.inputs.flatMap((input) => {
        if (input.nodeId !== id) return [input];
        return node.run ? [{ fileId: input.fileId, role: input.role }] : [];
      });
      const detached = recipe.textId === id;
      const textId = detached ? undefined : recipe.textId;
      const prompt = detached && !node.run ? textForDraft(recipe, board.nodes) : recipe.prompt;
      return { ...node, recipe: { ...recipe, inputs, textId, prompt } };
    });
  const sequence = board.sequence.filter((item) => !('nodeId' in item) || item.nodeId !== id);
  return { ...board, nodes, sequence, focus: board.focus === id ? null : board.focus };
}

export function boardEdges(nodes: readonly BoardNode[]) {
  return nodes.flatMap((node) => {
    if (node.kind !== 'video') return [];
    const parents = [
      ...new Set([node.recipe.textId, ...node.recipe.inputs.map((input) => input.nodeId)]),
    ];
    return parents.flatMap((from) => (from ? [{ from, to: node.id }] : []));
  });
}

export function nodeOutput(
  node: BoardNode,
  receipts: ReadonlyMap<string, Creation>,
): string | undefined {
  if (node.kind === 'asset') return node.fileId;
  if (node.kind !== 'video' || !node.run) return undefined;
  const receipt = receipts.get(node.run.intentId);
  if (receipt?.kind !== 'video') return undefined;
  const chosen = node.run.outputId;
  return chosen
    ? receipt.files.output.find((file) => file === chosen)
    : [...receipt.files.output].sort()[0];
}

/** The board records a preference among verified outputs, never infers roles from receipt order. */
export function bindOutputs(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
): VideoBoard {
  return {
    ...board,
    nodes: board.nodes.map((node) => {
      if (node.kind !== 'video' || !node.run || node.run.outputId) return node;
      const outputId = nodeOutput(node, receipts);
      return outputId ? { ...node, run: { ...node.run, outputId } } : node;
    }),
  };
}

export function textForDraft(recipe: VideoRecipe, nodes: readonly BoardNode[]) {
  if (!recipe.textId) return recipe.prompt;
  const text = nodes.find((item) => item.id === recipe.textId);
  return text?.kind === 'text' ? text.text : recipe.prompt;
}

export function recipeRequest(
  recipe: VideoRecipe,
  nodes: readonly BoardNode[],
): VideoRequest | null {
  const { textId: _, uniqueModelId, inputs, ...values } = recipe;
  if (!uniqueModelId) return null;
  return {
    ...values,
    uniqueModelId,
    prompt: textForDraft(recipe, nodes).trim(),
    shots: recipe.shots.map(({ seconds, prompt }) => ({ seconds, prompt })),
    inputs: inputs.map(({ fileId, role }) => ({ fileId, role })),
  };
}

export type InputSlot = { role: BoardInput['role']; replaceFileId?: string };

/** Only the image subsequence moves. Audio and any unresolved roles keep their exact positions. */
export function moveReference(recipe: VideoRecipe, from: number, to: number): VideoRecipe {
  const images = recipe.inputs.filter((item) => item.role === 'referenceImage');
  if (from === to || !images[from] || !images[to]) return recipe;
  const ordered = reorderLocally(images, from, to);
  let index = 0;
  const inputs = recipe.inputs.map((item) =>
    item.role === 'referenceImage' ? ordered[index++] : item,
  );
  return { ...recipe, inputs };
}

export function assignInput(recipe: VideoRecipe, input: BoardInput): VideoRecipe {
  if (recipe.inputs.some((item) => item.role === input.role && item.fileId === input.fileId))
    return recipe;
  // Single slots are replaced only after the caller has shown the role and requested confirmation.
  const inputs =
    input.role === 'referenceImage'
      ? [...recipe.inputs, input]
      : [...recipe.inputs.filter((item) => item.role !== input.role), input];
  let mode: VideoRecipe['mode'];
  switch (input.role) {
    case 'firstFrame':
    case 'lastFrame':
      mode =
        recipe.mode === 'keyframe' || inputs.some((item) => item.role === 'lastFrame')
          ? 'keyframe'
          : 'i2v';
      break;
    case 'referenceImage':
    case 'referenceAudio':
      mode = 'reference';
      break;
    case 'sourceVideo':
      mode = recipe.mode === 'edit' ? 'edit' : 'extend';
      break;
  }
  return { ...recipe, mode, inputs };
}

export function swapFrames(recipe: VideoRecipe): VideoRecipe {
  const swap = (role: VideoInput['role']) =>
    role === 'firstFrame' ? 'lastFrame' : role === 'lastFrame' ? 'firstFrame' : role;
  return { ...recipe, inputs: recipe.inputs.map((item) => ({ ...item, role: swap(item.role) })) };
}

export function rolesFor(media: BoardAsset['media']): BoardInput['role'][] {
  const roles: BoardInput['role'][] = [
    'firstFrame',
    'lastFrame',
    'referenceImage',
    'referenceAudio',
    'sourceVideo',
  ];
  return roles.filter((role) => inputKind(role) === media);
}
