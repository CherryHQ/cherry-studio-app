import { useEffect, useState } from 'react';

/** Tracks elapsed milliseconds since mount, ticking every `intervalMs` while `isActive` is true. */
export function useElapsedTime(isActive: boolean, intervalMs = 1000): number {
  const [startedAt] = useState(Date.now);
  const [now, setNow] = useState(startedAt);

  useEffect(() => {
    if (!isActive) return;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, isActive]);

  return Math.max(0, now - startedAt);
}

/** Counts time spent active, pausing between intervals and resetting on demand. */
export function useActiveElapsedTime(isActive: boolean) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isActive) return;
    let lastTick = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastTick;
      lastTick = now;
      setElapsedMs((current) => current + elapsed);
    }, 1000);
    return () => clearInterval(timer);
  }, [isActive]);

  return { elapsedMs, reset: () => setElapsedMs(0) };
}
