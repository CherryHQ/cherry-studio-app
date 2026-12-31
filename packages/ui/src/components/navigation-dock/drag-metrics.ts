import type { DockRect, NavDragMetrics } from './types';

const DOCK_HIT_SLOP_TOP = 72;
const DOCK_HIT_SLOP_X = 16;
const DRAG_OUT_THRESHOLD = 56;
const RAIL_HIT_SLOP_X = 56;
const RAIL_HIT_SLOP_Y = 28;
const RAIL_DRAG_OUT_THRESHOLD = 56;

export function resolveDragMetrics(
  dockRect: DockRect | null,
  pinnedCount: number,
  source: 'dock' | 'more',
  x: number,
  y: number,
  orientation: 'horizontal' | 'vertical' | 'vertical-left',
  canUnpin: boolean,
): NavDragMetrics {
  'worklet';
  if (!dockRect || dockRect.width <= 0 || dockRect.height <= 0) {
    return { draggingOut: false, insertIndex: pinnedCount, overDock: false };
  }

  const maxMiddleSlot = Math.max(0, source === 'more' ? pinnedCount : pinnedCount - 1);

  if (orientation !== 'horizontal') {
    const distanceFromRail =
      orientation === 'vertical-left' ? x - (dockRect.x + dockRect.width) : dockRect.x - x;
    const overDock =
      distanceFromRail <= RAIL_HIT_SLOP_X &&
      y >= dockRect.y - RAIL_HIT_SLOP_Y &&
      y <= dockRect.y + dockRect.height + RAIL_HIT_SLOP_Y;
    const draggingOut = source === 'dock' && canUnpin && distanceFromRail > RAIL_DRAG_OUT_THRESHOLD;
    // Map across the centered middle band [18%..82%] vertically so top/bottom ends stay symmetrical.
    const middleStart = dockRect.height * 0.18;
    const middleHeight = Math.max(1, dockRect.height * 0.64);
    const normalizedY = Math.max(0, Math.min(0.999, (y - dockRect.y - middleStart) / middleHeight));
    const insertIndex = Math.floor(normalizedY * (maxMiddleSlot + 1));
    return { draggingOut, insertIndex, overDock };
  }

  const overDock =
    y >= dockRect.y - DOCK_HIT_SLOP_TOP &&
    x >= dockRect.x - DOCK_HIT_SLOP_X &&
    x <= dockRect.x + dockRect.width + DOCK_HIT_SLOP_X;

  const draggingOut = source === 'dock' && canUnpin && y < dockRect.y - DRAG_OUT_THRESHOLD;

  // Map across the centered middle band [18%..82%] so the outer buttons leave symmetrical drop slots.
  const middleStart = dockRect.width * 0.18;
  const middleWidth = Math.max(1, dockRect.width * 0.64);
  const normalizedX = Math.max(0, Math.min(0.999, (x - dockRect.x - middleStart) / middleWidth));
  const insertIndex = Math.floor(normalizedX * (maxMiddleSlot + 1));

  return { draggingOut, insertIndex, overDock };
}

export function sameDragMetrics(left: NavDragMetrics, right: NavDragMetrics) {
  'worklet';
  return (
    left.overDock === right.overDock &&
    left.insertIndex === right.insertIndex &&
    left.draggingOut === right.draggingOut
  );
}
