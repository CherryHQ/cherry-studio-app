export const TRIGGER_TICKS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'] as const;
export const MAX_TRIGGER_TICKS = TRIGGER_TICKS.length;
const TICK_MIN_WIDTH = 5.5;
export const TICK_MAX_WIDTH = 13;
const TICK_MIN_OPACITY = 0.22;
const TICK_MAX_OPACITY = 0.68;
const TICK_MIN_SCALE_Y = 0.75;
const TICK_FISHEYE_RADIUS = 1.65;
export const TICK_WIDTH_STYLE = { width: TICK_MAX_WIDTH } as const;

export function resolveTurnDirectoryTickCount(turnCount?: number): number {
  if (turnCount === undefined || !Number.isFinite(turnCount)) return MAX_TRIGGER_TICKS;
  return Math.min(MAX_TRIGGER_TICKS, Math.max(2, Math.floor(turnCount)));
}

export function getFisheyeTickMetrics(progress: number, index: number, count: number) {
  'worklet';
  const clamped = Math.min(1, Math.max(0, progress));
  const focus = count > 1 ? clamped * (count - 1) : 0;
  const distance = Math.abs(index - focus);
  const normalized = Math.min(1, distance / TICK_FISHEYE_RADIUS);
  const influence = (1 - normalized) * (1 - normalized) * (1 + 2 * normalized);
  return {
    width: TICK_MIN_WIDTH + (TICK_MAX_WIDTH - TICK_MIN_WIDTH) * influence,
    opacity: TICK_MIN_OPACITY + (TICK_MAX_OPACITY - TICK_MIN_OPACITY) * influence,
    scaleY: TICK_MIN_SCALE_Y + (1 - TICK_MIN_SCALE_Y) * influence,
  };
}
