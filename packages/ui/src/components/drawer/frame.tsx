import { Fragment, type ReactElement, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { drawerMetrics, resolveSidebarHeaderTop } from '../../layout/drawer-metrics';
import { EdgeGuard } from '../../materials/edge-guard';
import { ProgressiveBlur } from '../progressive-blur';
import { ScrollInteractionBoundary } from '../scroll-interaction';
import { DrawerBranchScrollView, type RenderDrawerViewport } from './branch-viewport';
import { useDockMetrics } from './use-dock-metrics';

const DRAWER_HEADER_FADE_TAIL = 22;

function useHeader(headerHeight: number) {
  const { top, left } = useSafeAreaInsets();
  const rowTop = resolveSidebarHeaderTop(top, headerHeight);
  return {
    rowTop,
    left,
    headerInset: rowTop + drawerMetrics.headerRowHeight + drawerMetrics.headerGapY,
  };
}

export function DrawerHeader({
  headerHeight,
  children,
}: {
  headerHeight: number;
  children: ReactNode;
}) {
  const { rowTop, left, headerInset } = useHeader(headerHeight);
  const rowBottom = rowTop + drawerMetrics.headerRowHeight;
  const backdropHeight = headerInset + DRAWER_HEADER_FADE_TAIL;
  const solidFraction =
    backdropHeight > 0 ? Math.min(0.72, Math.max(0.46, (rowBottom - 4) / backdropHeight)) : 0.62;
  return (
    <View className="absolute top-0 right-0 left-0" pointerEvents="box-none">
      <View pointerEvents="none" style={{ height: backdropHeight }}>
        <ProgressiveBlur
          edge="top"
          solidFraction={solidFraction}
          surface="sidebar"
          testID="sidebar-header-blur"
          tintStrength="regular"
        />
      </View>
      <ProgressiveBlur.EdgeContainer
        edge="top"
        effectStyle="soft"
        style={{
          height: drawerMetrics.headerRowHeight,
          left: 0,
          position: 'absolute',
          right: 0,
          top: rowTop,
        }}
        testID="sidebar-header-edge-container"
      >
        <View
          className="flex-1 flex-row items-center gap-2 px-5"
          style={{ paddingLeft: 20 + left }}
        >
          {children}
        </View>
      </ProgressiveBlur.EdgeContainer>
    </View>
  );
}

/** One vertical scroll owner clears both floating edges, with or without a dock. */
export function DrawerBody({
  headerHeight,
  dockHeight,
  onEndReached,
  children,
}: {
  headerHeight: number;
  dockHeight?: number;
  onEndReached(): void;
  children: (render: RenderDrawerViewport) => ReactElement;
}) {
  const insets = useSafeAreaInsets();
  const { headerInset } = useHeader(headerHeight);
  const { bottomPadding: dockBottomPadding } = useDockMetrics();
  const bodyBottomPadding =
    dockHeight === undefined
      ? insets.bottom + 12
      : dockBottomPadding + dockHeight + drawerMetrics.headerGapY;
  return (
    <ProgressiveBlur.Target className="bg-background dark:bg-sidebar">
      <ScrollInteractionBoundary>
        {(scrollHandlers) =>
          children((header, list) => (
            <DrawerBranchScrollView
              {...scrollHandlers}
              topInset={headerInset}
              onEndReached={onEndReached}
              contentContainerStyle={{
                // Clears the floating dock when visible, or keeps breathing room in wide-rail.
                paddingBottom: bodyBottomPadding,
                paddingLeft: insets.left,
                paddingTop: headerInset,
              }}
              contentInsetAdjustmentBehavior="never"
              showsVerticalScrollIndicator={false}
              list={list}
            >
              <Fragment>{header}</Fragment>
            </DrawerBranchScrollView>
          ))
        }
      </ScrollInteractionBoundary>
    </ProgressiveBlur.Target>
  );
}

export function DrawerFooter({
  dockHeight,
  onDockHeightChange,
  isSelecting,
  progress,
  isWideRail,
  leading,
  children,
  selection,
}: {
  dockHeight: number;
  onDockHeightChange: (height: number) => void;
  isSelecting: boolean;
  progress: SharedValue<number>;
  isWideRail: boolean;
  leading?: ReactNode;
  children: ReactNode;
  selection: ReactNode;
}) {
  const { bottomPadding, insetEnd, insetStart } = useDockMetrics();
  const fadeHeight = drawerMetrics.headerGapY * 2;
  const backgroundHeight = bottomPadding + dockHeight + fadeHeight;
  const normalStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.get(),
    transform: [{ translateY: -8 * progress.get() }],
  }));
  const selectionStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: 8 * (1 - progress.get()) }],
  }));
  return (
    <View
      className="absolute right-0 bottom-0 left-0 z-2"
      pointerEvents="box-none"
      style={{
        paddingBottom: bottomPadding,
        paddingEnd: insetEnd,
        paddingStart: insetStart,
      }}
    >
      {/* Tint the dock row through the bottom safe area, with a soft leading edge above it. */}
      <EdgeGuard.Sidebar edge="bottom" height={backgroundHeight} fadeHeight={fadeHeight} />
      <View onLayout={(event) => onDockHeightChange(event.nativeEvent.layout.height)}>
        <Animated.View
          accessibilityElementsHidden={isSelecting}
          className={
            isWideRail
              ? 'flex-row items-center justify-end'
              : 'flex-row items-center justify-between gap-2'
          }
          importantForAccessibility={isSelecting ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isSelecting ? 'none' : 'auto'}
          style={normalStyle}
        >
          {leading}
          <View
            className={
              isWideRail
                ? 'flex-row items-center gap-2'
                : 'min-w-0 flex-1 flex-row items-center justify-end gap-2'
            }
          >
            {children}
          </View>
        </Animated.View>
        <Animated.View
          accessibilityElementsHidden={!isSelecting}
          className="absolute inset-0 flex-row items-center justify-between gap-2"
          importantForAccessibility={isSelecting ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isSelecting ? 'auto' : 'none'}
          style={selectionStyle}
        >
          {selection}
        </Animated.View>
      </View>
    </View>
  );
}
