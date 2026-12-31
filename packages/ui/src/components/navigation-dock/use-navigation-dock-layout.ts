import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dockMetrics, resolveFloatingDockClearance } from '../../layout/dock-metrics';
import type { FoldRegion } from '../../layout/fold-region';
import { resolveNavigationShellMode } from '../../layout/navigation-mode';
import { useSystemBarSide } from '../../layout/system-bar';
import type { WindowClass } from '../../layout/window-class';
import type { DockRect, NavDragLayout } from './types';

type NavigationDockLayoutOptions<Id extends string> = {
  fold: FoldRegion | null;
  windowClass: WindowClass;
  pinnedTabs: readonly Id[];
  canUnpin: (tabs: readonly Id[], id: Id) => boolean;
  columnKey?: string;
};

/**
 * Measure the visible column and the resting dock without publishing pointer coordinates
 * through React. Keep removal eligibility synchronized with the current pin list.
 */
export function useNavigationDockLayout<Id extends string>({
  fold,
  windowClass,
  pinnedTabs,
  canUnpin,
  columnKey,
}: NavigationDockLayoutOptions<Id>) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const systemBarSide = useSystemBarSide();
  const shellMode = resolveNavigationShellMode({
    fold,
    height,
    insetLeft: insets.left,
    insetRight: insets.right,
    insetTop: insets.top,
    systemBarSide,
    width,
    windowClass,
  });
  const platform = Platform.OS;
  const [restingDockHeight, setRestingDockHeight] = useState<number>(
    platform === 'ios'
      ? dockMetrics.DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT
      : dockMetrics.DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  );
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const middleColumnWidth =
    shellMode === 'wide-rail' && columnKey ? (columnWidths[columnKey] ?? 0) : 0;

  const restingDockClearance =
    shellMode === 'compact-dock'
      ? resolveFloatingDockClearance(restingDockHeight, insets.bottom, platform)
      : 0;
  const dragPositionX = useSharedValue(0);
  const dragPositionY = useSharedValue(0);
  const dragPosition = useMemo(
    () => ({ x: dragPositionX, y: dragPositionY }),
    [dragPositionX, dragPositionY],
  );

  const dragOrientation =
    shellMode !== 'vertical-rail'
      ? 'horizontal'
      : systemBarSide === 'left'
        ? 'vertical-left'
        : 'vertical';
  const dragDockRect = useSharedValue<DockRect | null>(null);
  const dragLayout = useSharedValue<NavDragLayout<Id>>({
    pinnedCount: pinnedTabs.length,
    orientation: dragOrientation,
    removableTabs: [],
  });

  useLayoutEffect(() => {
    dragLayout.set({
      pinnedCount: pinnedTabs.length,
      orientation: dragOrientation,
      removableTabs: pinnedTabs.filter((id) => canUnpin(pinnedTabs, id)),
    });
  }, [canUnpin, dragLayout, dragOrientation, pinnedTabs]);

  const reportDockHeight = useCallback((nextHeight: number) => {
    if (nextHeight <= 0) return;
    setRestingDockHeight((prev) =>
      Math.abs(prev - nextHeight) < 1 ? prev : Math.round(nextHeight),
    );
  }, []);

  const reportMiddleColumnWidth = useCallback((source: string, nextWidth: number) => {
    const normalized = Math.max(0, Math.round(nextWidth));
    setColumnWidths((prev) =>
      (prev[source] ?? 0) === normalized ? prev : { ...prev, [source]: normalized },
    );
  }, []);

  const registerDockRect = useCallback(
    (rect: DockRect | null) => {
      dragDockRect.set(rect);
    },
    [dragDockRect],
  );

  return {
    shellMode,
    dragDockRect,
    dragLayout,
    dragPosition,
    registerDockRect,
    middleColumnWidth,
    reportMiddleColumnWidth,
    restingDockClearance,
    restingDockHeight,
    reportDockHeight,
  };
}
