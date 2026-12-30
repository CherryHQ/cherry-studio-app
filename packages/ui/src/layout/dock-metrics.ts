const WIDE_RAIL_WIDTH = 60;
const VERTICAL_RAIL_WIDTH = 64;
/** Align the compact field, reading button and floating conversation controls. */
const DOCK_HORIZONTAL_INSET = 16;
const DEFAULT_FLOATING_DOCK_ROW_HEIGHT = 46;
const DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT = 48;
const FLOATING_DOCK_CLEARANCE_GAP = 16;
const IOS_FLOATING_DOCK_CLEARANCE_GAP = 10;
const FLOATING_DOCK_SAFE_AREA_OFFSET = 16;
const IOS_FLOATING_DOCK_SAFE_AREA_OFFSET = 16;
const FLOATING_DOCK_ANDROID_BOTTOM_GAP = 8;
const FLOATING_DOCK_MIN_BOTTOM_PADDING = 12;
const IOS_FLOATING_DOCK_MIN_BOTTOM_PADDING = 10;

export function resolveFloatingDockBottomPadding(
  bottomInset: number,
  platform: string = 'ios',
): number {
  if (platform === 'android') {
    return Math.max(
      bottomInset + FLOATING_DOCK_ANDROID_BOTTOM_GAP,
      FLOATING_DOCK_MIN_BOTTOM_PADDING,
    );
  }
  if (platform === 'ios') {
    return Math.max(
      bottomInset - IOS_FLOATING_DOCK_SAFE_AREA_OFFSET,
      IOS_FLOATING_DOCK_MIN_BOTTOM_PADDING,
    );
  }
  return Math.max(bottomInset - FLOATING_DOCK_SAFE_AREA_OFFSET, FLOATING_DOCK_MIN_BOTTOM_PADDING);
}

/** Bottom clearance above `bottomInset` needed for overlays/composers to rest clear of the dock. */
export function resolveFloatingDockClearance(
  rowHeight: number,
  bottomInset: number,
  platform: string = 'ios',
): number {
  const gap = platform === 'ios' ? IOS_FLOATING_DOCK_CLEARANCE_GAP : FLOATING_DOCK_CLEARANCE_GAP;
  return (
    Math.max(0, resolveFloatingDockBottomPadding(bottomInset, platform) + rowHeight - bottomInset) +
    gap
  );
}

export const dockMetrics = {
  MASTER_COLUMN_WIDTH: 288,
  DOCK_HORIZONTAL_INSET,
  WIDE_RAIL_WIDTH,
  VERTICAL_RAIL_WIDTH,
  DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT,
  FLOATING_DOCK_CLEARANCE_GAP,
  IOS_FLOATING_DOCK_CLEARANCE_GAP,
  FLOATING_DOCK_ANDROID_BOTTOM_GAP,
  FLOATING_DOCK_MIN_BOTTOM_PADDING,
} as const;
