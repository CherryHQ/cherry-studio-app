import { useEffect, useEffectEvent } from 'react';

/**
 * Shared interval driver for Swarm Stage replay playback.
 * Lives in `src/frontend/hooks` so feature controllers remain effect- and raw-timer-free.
 */
export function useSwarmPlaybackTimer(active: boolean, intervalMs: number, onTick: () => void) {
  const handleTick = useEffectEvent(onTick);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      handleTick();
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [active, intervalMs]);
}
