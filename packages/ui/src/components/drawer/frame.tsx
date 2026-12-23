import { Fragment, type ReactElement, type ReactNode, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { drawerMetrics, resolveSidebarHeaderTop } from '../../layout/drawer-metrics';
import {
  ConversationPhoto,
  type ConversationPhotoSource,
} from '../../materials/conversation-photo';
import { EdgeGuard } from '../../materials/edge-guard';
import { duration } from '../../motion/tokens';
import { GestureTouchBarrier } from '../../utils/gesture-touch-barrier';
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
  overPhoto = false,
  children,
}: {
  headerHeight: number;
  overPhoto?: boolean;
  children: ReactNode;
}) {
  const { rowTop, left, headerInset } = useHeader(headerHeight);
  const rowBottom = rowTop + drawerMetrics.headerRowHeight;
  const backdropHeight = headerInset + DRAWER_HEADER_FADE_TAIL;
  const fadeHeight = DRAWER_HEADER_FADE_TAIL + drawerMetrics.headerGapY;
  const solidFraction =
    backdropHeight > 0 ? Math.min(0.72, Math.max(0.46, (rowBottom - 4) / backdropHeight)) : 0.62;
  return (
    <View className="absolute top-0 right-0 left-0" pointerEvents="box-none">
      <View pointerEvents="none" style={{ height: backdropHeight }}>
        {overPhoto ? (
          <ProgressiveBlur
            edge="top"
            solidFraction={solidFraction}
            surface="sidebar"
            testID="sidebar-header-blur"
            tintStrength="regular"
          />
        ) : (
          <EdgeGuard.Sidebar edge="top" fadeHeight={fadeHeight} height={backdropHeight} />
        )}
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
  photo,
  onEndReached,
  children,
}: {
  headerHeight: number;
  dockHeight?: number;
  photo?: ConversationPhotoSource;
  onEndReached(): void;
  children: (render: RenderDrawerViewport) => ReactElement;
}) {
  const insets = useSafeAreaInsets();
  const { headerInset } = useHeader(headerHeight);
  const { bottomPadding: dockBottomPadding } = useDockMetrics();
  // Keep the photo behind the floating controls, but clip moving titles before they reach them.
  const dockInset = dockHeight === undefined ? 0 : dockBottomPadding + dockHeight;
  const topInset = photo ? drawerMetrics.headerGapY : headerInset;
  const bottomGap = dockHeight === undefined ? insets.bottom + 12 : drawerMetrics.headerGapY;
  const scrollStyle = useMemo(
    () => (photo ? { marginTop: headerInset - topInset, marginBottom: dockInset } : undefined),
    [dockInset, headerInset, photo, topInset],
  );
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: photo ? bottomGap : dockInset + bottomGap,
      paddingLeft: insets.left,
      paddingTop: topInset,
    }),
    [bottomGap, dockInset, insets.left, photo, topInset],
  );
  return (
    <ProgressiveBlur.Target className="bg-background dark:bg-sidebar">
      {photo ? <ConversationPhoto photo={photo} scene="sidebar" /> : null}
      <ScrollInteractionBoundary>
        {(scrollHandlers) =>
          children((header, list) => (
            <DrawerBranchScrollView
              {...scrollHandlers}
              style={scrollStyle}
              topInset={topInset}
              onEndReached={onEndReached}
              contentContainerStyle={contentContainerStyle}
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
  overPhoto,
  onDockHeightChange,
  isSelecting,
  progress,
  isWideRail,
  leading,
  children,
  selection,
}: {
  dockHeight: number;
  overPhoto?: boolean;
  onDockHeightChange: (height: number) => void;
  isSelecting: boolean;
  progress: SharedValue<number>;
  isWideRail: boolean;
  leading?: ReactNode;
  children: ReactNode;
  selection: ReactNode;
}) {
  const { bottomPadding, insetEnd, insetStart } = useDockMetrics();
  const [selectionMounted, setSelectionMounted] = useState(isSelecting);
  if (isSelecting && !selectionMounted) {
    setSelectionMounted(true);
  }
  useEffect(() => {
    if (isSelecting || !selectionMounted) return;
    const timer = setTimeout(() => setSelectionMounted(false), duration.selectionExit);
    return () => clearTimeout(timer);
  }, [isSelecting, selectionMounted]);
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
    <View className="absolute right-0 bottom-0 left-0 z-2" pointerEvents="box-none">
      {overPhoto ? (
        <View
          className="absolute inset-x-0 bottom-0"
          pointerEvents="none"
          style={{ height: backgroundHeight }}
        >
          <ProgressiveBlur edge="bottom" surface="sidebar" tintStrength="subtle" />
          <ProgressiveBlur.EdgeContainer
            edge="bottom"
            effectStyle="soft"
            style={StyleSheet.absoluteFill}
            testID="sidebar-footer-edge-container"
          />
        </View>
      ) : (
        <EdgeGuard.Sidebar edge="bottom" height={backgroundHeight} fadeHeight={fadeHeight} />
      )}
      <GestureTouchBarrier>
        <View
          style={{
            paddingBottom: bottomPadding,
            paddingEnd: insetEnd,
            paddingStart: insetStart,
          }}
        >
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
            {selectionMounted ? (
              <Animated.View
                accessibilityElementsHidden={!isSelecting}
                className="absolute inset-0 flex-row items-center justify-between gap-2"
                importantForAccessibility={isSelecting ? 'auto' : 'no-hide-descendants'}
                pointerEvents={isSelecting ? 'auto' : 'none'}
                style={selectionStyle}
              >
                {selection}
              </Animated.View>
            ) : null}
          </View>
        </View>
      </GestureTouchBarrier>
    </View>
  );
}
