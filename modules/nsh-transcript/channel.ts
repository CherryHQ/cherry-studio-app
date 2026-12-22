import { deepEqual } from '@/shared/utils/deepEqual';

import type { TranscriptPacket, TranscriptRow, TranscriptSnapshot } from './protocol';

function changeSet(
  previous: TranscriptSnapshot | undefined,
  current: TranscriptSnapshot,
  followSend?: true,
  scrollTo?: string,
) {
  const changes: TranscriptPacket['changes'] = [];
  let reordered = previous?.rows.length !== current.rows.length;
  let prior: Map<string, TranscriptRow> | undefined;
  for (const [index, row] of current.rows.entries()) {
    let old = previous?.rows[index];
    if (previous && old?.id !== row.id) {
      reordered = true;
      prior ??= new Map(previous.rows.map((item) => [item.id, item]));
      old = prior.get(row.id);
    }
    if (old === row) continue;
    // A growing reply should not re-send its already finished process, sources and attachments.
    const sameMeta = deepEqual(old?.meta, row.meta);
    if (
      old &&
      sameMeta &&
      old.text === row.text &&
      old.status === row.status &&
      old.role === row.role &&
      old.pending === row.pending &&
      old.details === row.details &&
      old.footer === row.footer &&
      deepEqual(old.toolbar, row.toolbar)
    )
      continue;
    // Streaming often changes only the tail. Edits, retries and replaced drafts need full text.
    const change =
      sameMeta && old?.meta ? { ...row, meta: undefined, keepMeta: true as const } : row;
    changes.push(
      old?.text && row.text.startsWith(old.text)
        ? { ...change, append: true, text: row.text.slice(old.text.length) }
        : change,
    );
  }
  const order = reordered ? current.rows.map((row) => row.id) : undefined;
  const appearance = deepEqual(previous?.appearance, current.appearance)
    ? undefined
    : current.appearance;
  const initialMessageId = previous ? undefined : current.initialMessageId;
  const initialOffset = initialMessageId ? current.initialOffset : undefined;
  if (order || appearance || changes.length || followSend || scrollTo) {
    return { order, appearance, changes, initialMessageId, initialOffset, followSend, scrollTo };
  }
}

/**
 * Keep just one in-flight packet. React may coalesce props, so never compute a suffix against a
 * snapshot the view hasn't applied. While the engine is busy, only the latest source window matters.
 */
export function createTranscriptChannel(publish: (packet: string) => void) {
  let sent: TranscriptSnapshot | undefined;
  let latest: TranscriptSnapshot | undefined;
  let pendingSend: string | undefined;
  let sequence = 0;
  let waiting = false;
  let jump: { id: string; sequence?: number; resolve: (reached: boolean) => void } | undefined;

  function cancelJump() {
    jump?.resolve(false);
    jump = undefined;
  }

  function flush() {
    if (waiting || !latest || (sent === latest && !jump)) return;
    if (jump && !latest.rows.some((row) => row.id === jump?.id)) cancelJump();
    const followSend =
      pendingSend && latest.rows.some((row) => row.id === pendingSend && row.role === 'user');
    if (followSend || !latest.enteringMessageId) pendingSend = undefined;
    const patch = changeSet(sent, latest, followSend && !jump ? true : undefined, jump?.id);
    sent = latest;
    if (!patch) return;
    waiting = true;
    if (jump) jump.sequence = sequence + 1;
    publish(JSON.stringify({ ...patch, sequence: ++sequence } satisfies TranscriptPacket));
  }

  return {
    offer(snapshot: TranscriptSnapshot) {
      // A pending send can settle before the previous frame acknowledges. Keep the intent until
      // its user row is in the same window, even if the transient marker already disappeared.
      const id = snapshot.enteringMessageId;
      if (latest && id && id !== latest.enteringMessageId) {
        cancelJump();
        pendingSend = id;
      }
      latest = snapshot;
      flush();
    },
    cancelJump,
    scrollToMessage(id: string) {
      cancelJump();
      if (!latest?.rows.some((row) => row.id === id)) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        jump = { id, resolve };
        flush();
      });
    },
    acknowledge(received: number, reached?: string) {
      if (!waiting || received !== sequence) return false;
      if (jump?.sequence === received) {
        jump.resolve(
          reached === jump.id && Boolean(latest?.rows.some((row) => row.id === reached)),
        );
        jump = undefined;
      }
      waiting = false;
      flush();
      return true;
    },
    get waiting() {
      return waiting;
    },
  };
}
