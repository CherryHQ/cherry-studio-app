import { v7 as uuid } from 'uuid';

import type { VideoIntent, VideoTask, VideoReview } from '@/shared/contracts/videos';
import type { Creation } from '@/shared/data/types/creation';
import { UniqueModelIdSchema } from '@/shared/data/types/model';
import { VideoRequestSchema, type VideoRequest } from '@/shared/data/types/video';
import type { BoardVideo, VideoBoard, VideoRecipe } from '@/shared/data/types/videoBoard';

import { draftVideo, insertNode, recipeRequest, replaceNode, type Position } from './board';

export interface Proposal {
  nodeId: string;
  request: VideoRequest;
}
export interface Candidate extends Proposal {
  intentId: string;
}
export type Reviewed = Candidate & { review: Extract<VideoReview, { ok: true }> };
export type Accepted = Candidate & { jobId: string };

export function proposal(node: BoardVideo, board: VideoBoard): Proposal | undefined {
  if (node.run) return;
  const parsed = VideoRequestSchema.safeParse(recipeRequest(node.recipe, board.nodes));
  if (!parsed.success) return;
  const request = parsed.data;
  if (request.mode === 'multishot' ? request.shots.length < 2 : !request.prompt) return;
  return { nodeId: node.id, request };
}
export function candidate({ nodeId, request }: Proposal): Candidate {
  return { nodeId, request, intentId: uuid() };
}

export async function enqueueReviewed(
  orders: readonly Reviewed[],
  start: (input: VideoIntent, token: string) => Promise<{ jobId: string }>,
  signal: AbortSignal,
) {
  const accepted: Accepted[] = [];
  for (const { intentId, request, nodeId, review } of orders) {
    signal.throwIfAborted();
    try {
      const { jobId } = await start({ intentId, request }, review.token);
      accepted.push({ intentId, jobId, nodeId, request });
    } catch {
      // Stop here. Never replay a partially admitted batch or silently repeat the first request.
      break;
    }
  }
  return accepted;
}

/** Capture only the accepted takes. A second candidate gets a sibling in the same series. */
export function recordSubmissions(board: VideoBoard, accepted: readonly Accepted[]) {
  let next = board;
  for (const { nodeId, intentId, jobId, request } of accepted) {
    const source = board.nodes.find((node) => node.id === nodeId);
    if (source?.kind !== 'video' || source.run) continue;
    const existing = next.nodes.find((node) => node.id === nodeId);
    const duplicate = existing?.kind === 'video' && !!existing.run;
    const take: BoardVideo = {
      ...source,
      id: duplicate ? uuid() : source.id,
      recipe: {
        ...source.recipe,
        prompt: request.prompt,
        shots: source.recipe.shots.map((shot, i) => ({ ...shot, ...request.shots[i] })),
      },
      run: { intentId, jobId },
    };
    next = duplicate ? insertNode(next, take) : replaceNode(next, take);
  }
  return next;
}

export function recipeFromTask(task: VideoTask): VideoRecipe {
  return { ...task.request, shots: task.request.shots.map((shot) => ({ ...shot, id: uuid() })) };
}

/** Old receipts have file membership only. A guessed first/last frame would change the request. */
export function recipeFromReceipt(receipt: Creation): VideoRecipe {
  return {
    mode: 't2v',
    uniqueModelId: UniqueModelIdSchema.safeParse(receipt.modelId).data,
    prompt: receipt.prompt,
    inputs: [],
    shots: [],
  };
}

export function restoreTask(board: VideoBoard, task: VideoTask, point: Position) {
  const existing = board.nodes.find(
    (node) => node.kind === 'video' && node.run?.intentId === task.intentId,
  );
  if (existing) return { ...board, focus: existing.id };
  const node = draftVideo(point, recipeFromTask(task));
  return insertNode(board, { ...node, run: { intentId: task.intentId, jobId: task.job.id } });
}
