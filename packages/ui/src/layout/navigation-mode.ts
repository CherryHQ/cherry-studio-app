import { dockMetrics } from './dock-metrics';
import type { FoldRegion } from './fold-region';
import { isAcross, type WindowClass } from './window-class';

export type NavigationShellMode = 'compact-dock' | 'wide-rail' | 'vertical-rail';

const VERTICAL_LEADING_INSET_MAX = 24;
const VERTICAL_SYSTEM_INSET_MIN = 44;
const VERTICAL_TOP_INSET_MAX = 24;

type ShellModeInput = {
  fold: FoldRegion | null;
  height: number;
  insetLeft: number;
  insetRight: number;
  insetTop: number;
  systemBarSide?: 'left' | 'right' | 'none';
  width: number;
  windowClass: WindowClass;
};

/**
 * Resolves the active navigation shell posture from window geometry and platform safe areas:
 * - `vertical-rail`: Foldable display whose OS bar runs down either edge (e.g. iPhone Duo outer/landscape).
 * - `wide-rail`: Large tablet / landscape desktop-class width with permanent 60pt left icon rail.
 * - `compact-dock`: Phone / split-screen / narrow windows with bottom floating dock.
 */
export function resolveNavigationShellMode({
  fold,
  height,
  insetLeft,
  insetRight,
  insetTop,
  systemBarSide,
  width,
  windowClass,
}: ShellModeInput): NavigationShellMode {
  const hasTrailingSystemBar =
    width > 0 &&
    height > 0 &&
    insetLeft <= VERTICAL_LEADING_INSET_MAX &&
    insetRight >= VERTICAL_SYSTEM_INSET_MIN &&
    insetTop <= VERTICAL_TOP_INSET_MAX;

  // Only legacy clients without a UIKit observation infer placement from geometry.
  const vertical =
    systemBarSide === undefined
      ? hasTrailingSystemBar || (fold && !isAcross(fold) && windowClass === 'compact')
      : systemBarSide !== 'none';
  if (vertical) {
    return 'vertical-rail';
  }

  return windowClass === 'wide' ? 'wide-rail' : 'compact-dock';
}

/** Exclude the permanent rail from the part of the screen before a vertical hinge. */
export function resolveMasterColumnWidth(fold: FoldRegion | null) {
  return fold && !isAcross(fold)
    ? Math.max(240, fold.x - dockMetrics.WIDE_RAIL_WIDTH)
    : dockMetrics.MASTER_COLUMN_WIDTH;
}
