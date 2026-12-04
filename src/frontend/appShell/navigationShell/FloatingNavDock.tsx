import { Surface } from '@cherrystudio/ui/components';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, View, type ViewInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

import { resolveDockDragPreview } from './dockTabs';
import {
  navChromeTimingConfig,
  NavDragStatusPill,
  NavTabStrip,
  useMeasureNavBounds,
} from './NavTabStrip';
import { resolveFloatingDockBottomPadding, usesNativeCompactTabBar } from './shellMode';
import { useNavigationShell, useNavigationShellInteraction } from './state';

const DOCK_FADE_START = { x: 0.5, y: 0 } as const;
const DOCK_FADE_END = { x: 0.5, y: 1 } as const;
const DOCK_FADE_LOCATIONS = [0, 0.38, 1] as const;
const DOCK_FADE_STYLE = {
  bottom: 0,
  left: 0,
  position: 'absolute',
  right: 0,
  top: -18,
} as const;
const DOCK_FADE_VISIBLE_STYLE = {
  ...DOCK_FADE_STYLE,
  opacity: 1,
} as const;
const DOCK_FADE_HIDDEN_STYLE = {
  ...DOCK_FADE_STYLE,
  opacity: 0,
} as const;
const DOCK_CHAT_VISIBLE_STYLE = { opacity: 1 } as const;
const DOCK_CHAT_HIDDEN_STYLE = { opacity: 0 } as const;
const DOCK_TRAY_STYLE = {
  bottom: -6,
  left: 12,
  position: 'absolute',
  right: 12,
  top: -6,
} as const;

function toColor(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Bottom floating navigation dock for compact windows. */
export function FloatingNavDock() {
  const insets = useSafeAreaInsets();
  const {
    activeDestination,
    activeDockTab,
    isAtRoot,
    isOnboardingBlocking,
    isDockVisible,
    navigateToDestination,
    pinnedTabs,
    registerDockRect,
    reportDockHeight,
    shellMode,
  } = useNavigationShell();
  const { dragState } = useNavigationShellInteraction();

  const [defaultSurfaceColor, foregroundColor, mutedForegroundColor, rippleColor] = useThemeColor([
    'background',
    'foreground',
    'muted-foreground',
    'secondary',
  ]);
  const transparentDefaultSurface = toColor(
    useResolveClassNames('bg-background/0').backgroundColor,
    defaultSurfaceColor,
  );
  const defaultFadeColors = useMemo(
    () => [transparentDefaultSurface, defaultSurfaceColor, defaultSurfaceColor] as const,
    [defaultSurfaceColor, transparentDefaultSurface],
  );

  const rowRef = useRef<ViewInstance>(null);
  const preview = useMemo(
    () => resolveDockDragPreview(pinnedTabs, dragState),
    [dragState, pinnedTabs],
  );
  const isChatSurface = activeDestination === 'chat';

  const dockVisibility = useSharedValue(isDockVisible ? 1 : 0);
  const didMountVisibilityRef = useRef(false);

  useEffect(() => {
    if (!didMountVisibilityRef.current) {
      didMountVisibilityRef.current = true;
      return;
    }
    dockVisibility.set(withTiming(isDockVisible ? 1 : 0, navChromeTimingConfig));
  }, [dockVisibility, isDockVisible]);

  const animatedContainerStyle = useAnimatedStyle(() => {
    const progress = dockVisibility.get();
    return {
      opacity: progress,
      transform: [{ translateY: (1 - progress) * 20 }],
    };
  });

  const measureDockBounds = useMeasureNavBounds(
    rowRef,
    isDockVisible && shellMode === 'compact-dock' && isAtRoot,
    preview.tabs.length,
    Boolean(dragState),
    registerDockRect,
  );

  const handleRowLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      reportDockHeight(event.nativeEvent.layout.height);
      measureDockBounds();
    },
    [measureDockBounds, reportDockHeight],
  );

  if (
    usesNativeCompactTabBar(Platform?.OS ?? 'ios') ||
    isOnboardingBlocking ||
    shellMode !== 'compact-dock'
  ) {
    return null;
  }

  const bottomPadding = resolveFloatingDockBottomPadding(insets.bottom, Platform?.OS ?? 'ios');
  // Keep capsule width anchored to committed tabs while dragging so drop slot bounds stay stable.
  const committedTabCount = pinnedTabs.length + 2;
  const capsuleMaxWidth = committedTabCount <= 3 ? 316 : committedTabCount === 4 ? 348 : 364;
  const trayFillClassName =
    dragState?.overDock && preview.canDrop
      ? 'bg-secondary/25'
      : dragState?.overDock && preview.isFull
        ? 'bg-secondary/50'
        : dragState?.source === 'more'
          ? 'bg-secondary/10'
          : '';

  const dockRow = (
    <View
      ref={rowRef}
      className={
        isLiquidGlassAvailable
          ? 'flex-row items-center justify-center gap-1 p-1'
          : 'flex-row items-center justify-center gap-2 px-6'
      }
      onLayout={handleRowLayout}
      pointerEvents={isDockVisible ? 'auto' : 'none'}
      testID="floating-nav-row"
    >
      <NavTabStrip
        activeDockTab={activeDockTab}
        dragState={dragState}
        foregroundColor={foregroundColor}
        isGlassDock={isLiquidGlassAvailable}
        mutedForegroundColor={mutedForegroundColor}
        onSelectDestination={navigateToDestination}
        orientation="horizontal"
        pinnedTabs={pinnedTabs}
        preview={preview}
        rippleColor={rippleColor}
        testIDPrefix="floating-nav"
      />
    </View>
  );

  return (
    <Animated.View
      accessibilityElementsHidden={!isDockVisible}
      accessibilityRole="tablist"
      className="absolute right-0 bottom-0 left-0 z-20"
      importantForAccessibility={isDockVisible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isDockVisible ? 'box-none' : 'none'}
      style={[animatedContainerStyle, { paddingBottom: bottomPadding }]}
      testID="floating-nav-dock"
    >
      {!isLiquidGlassAvailable ? (
        <>
          <LinearGradient
            colors={defaultFadeColors}
            end={DOCK_FADE_END}
            locations={DOCK_FADE_LOCATIONS}
            pointerEvents="none"
            start={DOCK_FADE_START}
            style={isChatSurface ? DOCK_FADE_HIDDEN_STYLE : DOCK_FADE_VISIBLE_STYLE}
          />
          <View
            className="absolute inset-0 bg-chat-background"
            pointerEvents="none"
            style={isChatSurface ? DOCK_CHAT_VISIBLE_STYLE : DOCK_CHAT_HIDDEN_STYLE}
          />
        </>
      ) : null}
      <NavDragStatusPill
        containerClassName="items-center"
        dragState={dragState}
        pillTestID="floating-dock-status-pill"
        preview={preview}
        style={{ bottom: 60 + bottomPadding, left: 16, position: 'absolute', right: 16 }}
      />
      {isLiquidGlassAvailable ? (
        <View className="w-full px-5" pointerEvents="box-none">
          <View
            className="w-full self-center"
            pointerEvents="box-none"
            style={{ maxWidth: capsuleMaxWidth }}
          >
            <Surface interactive shape="pill" tone="chrome" testID="floating-nav-glass-capsule">
              <View className="relative" pointerEvents="box-none">
                {dragState ? (
                  <View
                    className={`absolute inset-0 rounded-full ${trayFillClassName}`}
                    pointerEvents="none"
                    testID="floating-dock-drop-tray"
                  />
                ) : null}
                {dockRow}
              </View>
            </Surface>
          </View>
        </View>
      ) : (
        <View className="relative" pointerEvents="box-none">
          {dragState ? (
            <View pointerEvents="none" style={DOCK_TRAY_STYLE}>
              <Surface shape="pill">
                <View
                  className={`h-14 w-full rounded-full ${trayFillClassName}`}
                  testID="floating-dock-drop-tray"
                />
              </Surface>
            </View>
          ) : null}
          {dockRow}
        </View>
      )}
    </Animated.View>
  );
}
