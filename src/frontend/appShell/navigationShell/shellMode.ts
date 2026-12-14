import { dockMetrics } from '@cherrystudio/ui/layout';

export const {
  WIDE_RAIL_WIDTH,
  MASTER_COLUMN_WIDTH: FILES_MASTER_WIDTH,
  VERTICAL_RAIL_WIDTH,
  DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT,
  FLOATING_DOCK_CLEARANCE_GAP,
  IOS_FLOATING_DOCK_CLEARANCE_GAP,
  FLOATING_DOCK_ANDROID_BOTTOM_GAP,
  FLOATING_DOCK_MIN_BOTTOM_PADDING,
} = dockMetrics;
export {
  type NavigationShellMode,
  resolveNavigationShellMode,
  resolveFloatingDockBottomPadding,
  resolveFloatingDockClearance,
} from '@cherrystudio/ui/layout';
