import type { TranscriptPacket, TranscriptSnapshot } from './protocol';

/** Queue only the latest order while the view is applying its previous update. */
export function createTranscriptChannel(publish: (packet: string) => void) {
  let sent: TranscriptSnapshot | undefined;
  let latest: TranscriptSnapshot | undefined;
  let pendingSend: string | undefined;
  let returnToEnd = false;
  let sequence = 0;
  let waiting = false;
  let jump: { id: string; sequence?: number; resolve: (reached: boolean) => void } | undefined;

  function cancelJump() {
    jump?.resolve(false);
    jump = undefined;
  }

  function flush() {
    if (waiting || !latest || (latest === sent && !jump && !returnToEnd)) return;
    const current = latest.order;
    if (jump && !current.includes(jump.id)) cancelJump();
    const followEnd = returnToEnd || (pendingSend && current.includes(pendingSend));
    if (followEnd || !latest.enteringMessageId) pendingSend = undefined;
    returnToEnd = false;
    const previous = sent?.order;
    const order =
      previous?.length === current.length && previous.every((id, index) => id === current[index])
        ? undefined
        : current;
    const insets =
      sent?.insets?.top === latest.insets?.top && sent?.insets?.bottom === latest.insets?.bottom
        ? undefined
        : latest.insets;
    const initialMessageId = sent ? undefined : latest.initialMessageId;
    const initialOffset = initialMessageId ? latest.initialOffset : undefined;
    sent = latest;
    if (!order && !insets && !followEnd && !jump) return;
    const patch = {
      order,
      insets,
      initialMessageId,
      initialOffset,
      followEnd: followEnd && !jump ? (true as const) : undefined,
      scrollTo: jump?.id,
    };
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
    scrollToEnd() {
      cancelJump();
      returnToEnd = true;
      flush();
    },
    scrollToMessage(id: string) {
      cancelJump();
      returnToEnd = false;
      if (!latest?.order.includes(id)) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        jump = { id, resolve };
        flush();
      });
    },
    acknowledge(received: number, reached?: string) {
      if (!waiting || received !== sequence) return false;
      if (jump?.sequence === received) {
        jump.resolve(reached === jump.id && Boolean(latest?.order.includes(reached)));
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
