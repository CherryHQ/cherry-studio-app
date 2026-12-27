import { v7 as uuid } from 'uuid';

import type { VideoSource } from '@/shared/contracts/videoEditing';
import type { BoardClip, VideoBoard } from '@/shared/data/types/videoBoard';
import type { VideoLayout } from '@/shared/data/types/videoEditing';

import { isClip } from './storyboard';

export function setBoundary(
  clip: BoardClip,
  which: 'inMs' | 'outMs',
  ms: number,
  durationMs: number,
) {
  const point = Math.round(ms);
  if (!Number.isFinite(point)) return clip;
  if (which === 'inMs') return { ...clip, inMs: Math.max(0, Math.min(clip.outMs - 1, point)) };
  return { ...clip, outMs: Math.min(durationMs, Math.max(clip.inMs + 1, point)) };
}

export function splitClip(board: VideoBoard, clip: BoardClip, ms: number): VideoBoard {
  if (!Number.isSafeInteger(ms) || !(clip.inMs < ms && ms < clip.outMs)) return board;
  const index = board.sequence.findIndex((item) => item.id === clip.id);
  const previous = board.sequence[index];
  if (!previous || !isClip(previous) || previous.fileId !== clip.fileId) return board;
  const sequence = board.sequence.slice();
  sequence.splice(index, 1, { ...clip, outMs: ms }, { ...clip, id: uuid(), inMs: ms });
  return { ...board, sequence };
}

export function layoutFor(source: VideoSource): VideoLayout {
  return {
    ratio: source.width === source.height ? '1:1' : source.width > source.height ? '16:9' : '9:16',
    resolution: '720p',
    fit: 'contain',
  };
}

export function playableSequence(board: VideoBoard, sources: ReadonlyMap<string, VideoSource>) {
  return board.sequence.flatMap((item, index) => {
    if (!isClip(item)) return [];
    const source = sources.get(item.fileId);
    if (!source || item.outMs > source.durationMs) return [];
    return [{ clip: item, source, index }];
  });
}

export type PlayableScene = ReturnType<typeof playableSequence>[number];

/** A preview is allowed to skip gaps. Deliverables always cover the entire ordered selection. */
export function deliveryPlan(board: VideoBoard, sources: ReadonlyMap<string, VideoSource>) {
  const scenes = playableSequence(board, sources);
  const layout = board.layout ?? (scenes.length ? layoutFor(scenes[0].source) : undefined);
  const ready = new Set(scenes.map((item) => item.index));
  const missing = board.sequence.flatMap((_, index) => (ready.has(index) ? [] : [index + 1]));
  const composition =
    layout && !missing.length && scenes.length
      ? { ...layout, clips: scenes.map(({ clip }) => clip) }
      : undefined;
  return { scenes, layout, missing, composition };
}
