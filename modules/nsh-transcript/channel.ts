import type {
  TranscriptPacket,
  TranscriptSnapshot,
  TranscriptRow,
  TranscriptUpdate,
  TranscriptPart,
  TranscriptPartUpdate,
  TranscriptValue,
} from './protocol';

type Action = { id: string; disabled?: boolean; onPress: () => void };

/** Coalesce row changes while the native list applies its previous update. */
export function createTranscriptChannel(windowId: string, publish: (packet: string) => void) {
  let sent: TranscriptSnapshot | undefined;
  let latest: TranscriptSnapshot | undefined;
  let pendingSend: string | undefined;
  let returnToEnd = false;
  const pending = new Map<string, TranscriptUpdate>();
  // A field or a thumbnail changes independently of the surrounding streaming Markdown.
  const parts = new Map<string, TranscriptPartUpdate>();
  const handlers = new Map<
    string,
    { revision: number; part: TranscriptPart; change?: (value?: TranscriptValue) => void }
  >();
  const bindings = new Map<
    string,
    { revision: number; actions: readonly Action[]; selecting: boolean }
  >();
  let revision = 0;
  let sequence = 0;
  let waiting = false;
  let jump: { id: string; sequence?: number; resolve: (reached: boolean) => void } | undefined;

  function cancelJump() {
    jump?.resolve(false);
    jump = undefined;
  }

  function flush() {
    if (
      waiting ||
      !latest ||
      (latest === sent && !jump && !returnToEnd && !pending.size && !parts.size)
    )
      return;
    const current = latest.order;
    if (jump && !current.includes(jump.id)) cancelJump();
    const followEnd = returnToEnd || (pendingSend && current.includes(pendingSend));
    if (followEnd || !latest.enteringMessageId) pendingSend = undefined;
    returnToEnd = false;
    const previous = sent?.order;
    const order =
      previous === current ||
      (previous?.length === current.length && previous.every((id, index) => id === current[index]))
        ? undefined
        : current;
    const insets =
      sent?.insets?.top === latest.insets?.top && sent?.insets?.bottom === latest.insets?.bottom
        ? undefined
        : latest.insets;
    const initialMessageId = sent ? undefined : latest.initialMessageId;
    const initialOffset = initialMessageId ? latest.initialOffset : undefined;
    const appearance = latest.appearance !== sent?.appearance ? latest.appearance : undefined;
    const rows = pending.size ? Array.from(pending.values()) : undefined;
    const changes = parts.size ? Array.from(parts.values()) : undefined;
    parts.clear();
    pending.clear();
    sent = latest;
    if (!order && !insets && !followEnd && !jump && !rows && !changes && !appearance) return;
    const patch = {
      order,
      rows,
      parts: changes,
      appearance,
      insets,
      initialMessageId,
      initialOffset,
      followEnd: followEnd && !jump ? (true as const) : undefined,
      scrollTo: jump?.id,
    };
    waiting = true;
    if (jump) jump.sequence = sequence + 1;
    publish(
      JSON.stringify({ ...patch, windowId, sequence: ++sequence } satisfies TranscriptPacket),
    );
  }

  return {
    bind(id: string, row: TranscriptRow, actions: readonly Action[] = []) {
      const binding = { revision: ++revision, actions, selecting: !!row.selection };
      bindings.set(id, binding);
      if (!pending.size) queueMicrotask(flush);
      pending.set(id, { id, revision, row });
      return () => {
        if (bindings.get(id) !== binding) return;
        bindings.delete(id);
        pending.delete(id);
      };
    },
    bindPart(
      id: string,
      key: string,
      part: TranscriptPart,
      change?: (value?: TranscriptValue) => void,
    ) {
      const slot = JSON.stringify([id, key]);
      const handler = { revision: ++revision, part, change };
      handlers.set(slot, handler);
      if (!parts.size) queueMicrotask(flush);
      parts.set(slot, { id, key, revision, part });
      return () => {
        if (handlers.get(slot) !== handler) return;
        handlers.delete(slot);
        if (!parts.size) queueMicrotask(flush);
        parts.set(slot, { id, key, revision: ++revision });
      };
    },
    invoke(id: string, version: number, action: string, key?: string, value?: TranscriptValue) {
      if (key !== undefined) {
        const handler = handlers.get(JSON.stringify([id, key]));
        if (!handler || handler.part.disabled || bindings.get(id)?.selecting !== false) return;
        // Keystrokes can outpace acknowledgements. Only the same mounted field can
        // accept a newer edit. Presses always require the exact displayed revision.
        if (
          handler.part.field
            ? action !== handler.part.field || value === undefined
            : action !== 'press' || version !== handler.revision || value !== undefined
        )
          return;
        handler.change?.(value);
        return;
      }
      const binding = bindings.get(id);
      if (binding?.revision !== version) return;
      const item = binding.actions.find((item) => item.id === action);
      if (item && !item.disabled) item.onPress();
    },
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
