import { v7 as uuid } from 'uuid';

import type { VideoSource } from '@/shared/contracts/videoEditing';
import type {
  BoardClip,
  BoardSequenceItem,
  BoardVideo,
  VideoBoard,
} from '@/shared/data/types/videoBoard';
import { reorderLocally } from '@/shared/utils/reorder';

import { draftVideo, insertNode, textForDraft, type Position } from './board';

export function isClip(item: BoardSequenceItem): item is BoardClip {
  return 'fileId' in item;
}

export function addScene(board: VideoBoard, node: BoardVideo): VideoBoard {
  if (board.sequence.some((item) => !isClip(item) && item.nodeId === node.id)) return board;
  return { ...board, sequence: [...board.sequence, { id: uuid(), nodeId: node.id }] };
}

export function newScene(board: VideoBoard, point: Position) {
  const draft = draftVideo(point);
  return addScene(insertNode(board, draft), draft);
}

/** Keep the original multi-shot recipe. Independent prompts remain unsent and require a new review. */
export function separateShots(board: VideoBoard, node: BoardVideo) {
  const { recipe } = node;
  if (recipe.mode !== 'multishot' || recipe.shots.length < 2 || recipe.inputs.length) return board;
  const context = textForDraft(recipe, board.nodes);
  let next = board;
  for (const shot of recipe.shots) {
    const draft = draftVideo(
      { x: node.x + 300, y: node.y },
      {
        ...recipe,
        mode: 't2v',
        prompt: [context, shot.prompt].filter(Boolean).join('\n'),
        textId: undefined,
        duration: shot.seconds,
        shots: [],
      },
    );
    next = addScene(insertNode(next, draft), draft);
  }
  const index = board.sequence.findIndex((item) => !isClip(item) && item.nodeId === node.id);
  if (index < 0) return next;
  const sequence = board.sequence.slice();
  sequence.splice(index, 1, ...next.sequence.slice(board.sequence.length));
  return { ...next, sequence };
}

export function moveScene(board: VideoBoard, from: number, to: number): VideoBoard {
  if (from === to || !board.sequence[from] || !board.sequence[to]) return board;
  return { ...board, sequence: reorderLocally(board.sequence, from, to) };
}

export function fullClip(source: VideoSource, previous?: BoardSequenceItem): BoardClip {
  return {
    id: previous?.id ?? uuid(),
    fileId: source.fileId,
    inMs: 0,
    outMs: source.durationMs,
    muted: previous && isClip(previous) ? previous.muted : false,
  };
}

/** A late receipt is never a write. Only the user can replace an item they are still viewing. */
export function acceptClip(
  board: VideoBoard,
  clip: BoardClip,
  previous?: BoardSequenceItem,
): VideoBoard {
  if (!previous) return { ...board, sequence: [...board.sequence, clip] };
  if (clip.id !== previous.id || !board.sequence.includes(previous)) return board;
  return { ...board, sequence: board.sequence.map((item) => (item === previous ? clip : item)) };
}

export function duplicateClip(board: VideoBoard, clip: BoardClip) {
  const index = board.sequence.indexOf(clip);
  if (index < 0) return board;
  const sequence = board.sequence.slice();
  sequence.splice(index + 1, 0, { ...clip, id: uuid() });
  return { ...board, sequence };
}
