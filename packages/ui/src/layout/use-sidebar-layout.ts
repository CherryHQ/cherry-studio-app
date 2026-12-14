import { useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dockMetrics } from './dock-metrics';
import { useWindowFoldRegion } from './fold-region';
import {
  resolveSidebarColumn,
  resolveSidebarToggleAction,
  type SidebarColumn,
  type SidebarColumnContent,
} from './sidebar-column';

function sameSidebarColumn(a: SidebarColumn, b: SidebarColumn) {
  if (a.kind === 'permanent' && b.kind === 'permanent') {
    return a.content === b.content && a.width === b.width && a.foldGap === b.foldGap;
  }
  return a.kind === b.kind;
}

type SidebarLayoutOptions = {
  active: boolean;
  canOpenCompactDrawer: boolean;
  content: SidebarColumnContent;
  hasRail: boolean;
  isCollapsed: boolean;
  isWide: boolean;
};

/** Lay out the column inside the rail, then report only its contribution beyond the safe area. */
export function useSidebarLayout({
  active,
  canOpenCompactDrawer,
  content,
  hasRail,
  isCollapsed,
  isWide,
}: SidebarLayoutOptions) {
  const fold = useWindowFoldRegion();
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const railOffset = hasRail ? dockMetrics.WIDE_RAIL_WIDTH : 0;
  const resolvedColumn = resolveSidebarColumn({
    active,
    canOpenCompactDrawer,
    content,
    isCollapsed,
    isWide,
    fold: fold && hasRail ? { ...fold, x: Math.max(0, fold.x - railOffset) } : fold,
    insetLeft: left,
    insetRight: right,
    windowWidth: Math.max(0, width - railOffset),
  });
  // Keep the context stable when the window changes without changing the drawer geometry.
  const [column, setColumn] = useState(resolvedColumn);
  if (!sameSidebarColumn(column, resolvedColumn)) setColumn(resolvedColumn);
  return {
    column,
    action: resolveSidebarToggleAction(column),
    reservedWidth: column.kind === 'permanent' ? Math.max(0, column.width - left) : 0,
  };
}
