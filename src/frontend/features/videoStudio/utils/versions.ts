import type { Creation } from '@/shared/data/types/creation';
import type { VideoBoard } from '@/shared/data/types/videoBoard';

import { nodeOutput } from './board';

/** Only explicit siblings with a current, matching receipt qualify. Equal prompts are not lineage. */
export function versionsFor(
  board: VideoBoard,
  receipts: ReadonlyMap<string, Creation>,
  id: string,
) {
  const origin = board.nodes.find((n) => n.id === id);
  if (origin?.kind !== 'video') return [];
  return board.nodes.flatMap((node) => {
    if (node.kind !== 'video' || !node.run || node.seriesId !== origin.seriesId) return [];
    const fileId = nodeOutput(node, receipts);
    const receipt = receipts.get(node.run.intentId);
    return fileId && receipt ? [{ node, fileId, receipt }] : [];
  });
}
