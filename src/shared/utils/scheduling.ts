// The native parser sees a whole growing part on each commit. Retain the
// long-document budget, but never charge a new part for earlier work.
const MIN_TEXT_INTERVAL_MS = 50;
const MAX_TEXT_INTERVAL_MS = 3000;
const TEXT_CHARS_PER_MS = 150;

export function getStreamingTextIntervalMs(previousLength: number): number {
  if (previousLength === 0) return 0;
  return Math.min(
    MAX_TEXT_INTERVAL_MS,
    Math.max(MIN_TEXT_INTERVAL_MS, previousLength / TEXT_CHARS_PER_MS),
  );
}

export interface ScheduledFlush {
  schedule(intervalMs: number): void;
  markFlushed(): void;
  cancel(): void;
  isScheduled(): boolean;
}

/**
 * Space out publications from the last flush, including time spent waiting for
 * input. A more urgent part may bring the deadline forward, never postpone it.
 * Zero still coalesces a synchronous burst.
 */
export function createScheduledFlush(run: () => void): ScheduledFlush {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;
  let lastFlush: number | undefined;

  const cancel = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };

  // Structural events can publish synchronously outside the timer.
  const markFlushed = () => {
    cancel();
    lastFlush = Date.now();
  };

  const schedule = (intervalMs: number) => {
    const now = Date.now();
    const next = Math.min(lastFlush ?? now, now) + intervalMs;
    if (timer !== undefined && next >= deadline) return;
    cancel();
    deadline = next;
    timer = setTimeout(
      () => {
        timer = undefined;
        lastFlush = Date.now();
        run();
      },
      Math.max(0, next - now),
    );
  };

  return { schedule, markFlushed, cancel, isScheduled: () => timer !== undefined };
}
