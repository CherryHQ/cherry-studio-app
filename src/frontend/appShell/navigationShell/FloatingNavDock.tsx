import { BottomTabBar, type BottomTabBarItem, Surface } from '@cherrystudio/ui/components';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { LinearGradient } from 'expo-linear-gradient';
import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, Platform, View, type ViewInstance } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import {
  type DockDragPreviewState,
  getNavTitleKey,
  type NavDestinationId,
  type NavTabId,
  resolveDockDragPreview,
} from './dockTabs';
import { NavIcon } from './NavIcon';
import {
  navChromeTimingConfig,
  NavDragStatusPill,
  NavTabStrip,
  useMeasureNavBounds,
} from './NavTabStrip';
import { resolveFloatingDockBottomPadding } from './shellMode';
import { type NavDragState, useNavigationShell, useNavigationShellInteraction } from './state';
import { usePinDragGesture } from './usePinDragGesture';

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

const DockMiddleTabGestureWrapper = memo(function DockMiddleTabGestureWrapper({
  children,
  tabId,
}: {
  children: ReactNode;
  tabId: NavigationPinTabId;
}) {
  const panGesture = usePinDragGesture(tabId, 'dock');
  return <GestureDetector gesture={panGesture}>{children}</GestureDetector>;
});

type IosDockTabBarProps = {
  activeDockTab: NavTabId | undefined;
  dragState: NavDragState | null;
  foregroundColor: string;
  isDockVisible: boolean;
  mutedForegroundColor: string;
  onLayout: (event: LayoutChangeEvent) => void;
  onSelectDestination: (id: NavDestinationId) => void;
  pinnedTabs: readonly NavigationPinTabId[];
  preview: DockDragPreviewState;
  rowRef: RefObject<ViewInstance | null>;
};

function IosDockTabBar({
  activeDockTab,
  dragState,
  foregroundColor,
  isDockVisible,
  mutedForegroundColor,
  onLayout,
  onSelectDestination,
  pinnedTabs,
  preview,
  rowRef,
}: IosDockTabBarProps) {
  const { t } = useTranslation();
  const isDragOutUnpinning =
    dragState?.source === 'dock' && dragState.draggingOut && !preview.tabs.includes(dragState.id);

  const renderedTabs = useMemo(() => {
    const entries = preview.tabs.map((id) => ({ detached: false, id }));
    if (isDragOutUnpinning && dragState) {
      const originalMiddleIndex = pinnedTabs.indexOf(dragState.id);
      const insertAt = Math.min(entries.length, Math.max(1, originalMiddleIndex + 1));
      entries.splice(insertAt, 0, { detached: true, id: dragState.id });
    }
    return entries;
  }, [dragState, isDragOutUnpinning, pinnedTabs, preview.tabs]);

  const items = useMemo<BottomTabBarItem<NavTabId>[]>(
    () =>
      renderedTabs.map(({ detached, id: tabId }) => ({
        accessibilityLabel: t(getNavTitleKey(tabId)),
        detached,
        isPreview: !detached && tabId === preview.previewTabId && dragState?.source === 'more',
        renderIcon: ({ isActive }) => {
          const isDragPreview =
            !detached &&
            ((tabId === preview.previewTabId && dragState?.source === 'more') ||
              (dragState?.source === 'dock' && dragState.id === tabId && !dragState.draggingOut));
          const isVisualActive = isActive || isDragPreview;
          return (
            <NavIcon
              color={isVisualActive ? foregroundColor : mutedForegroundColor}
              filled={isVisualActive}
              id={tabId}
              size={24}
              strokeWidth={2}
            />
          );
        },
        testID: `floating-nav-tab-${tabId}`,
        value: tabId,
      })),
    [dragState, foregroundColor, mutedForegroundColor, preview.previewTabId, renderedTabs, t],
  );

  const renderItemWrapper = useCallback((item: BottomTabBarItem<NavTabId>, children: ReactNode) => {
    if (item.value === 'chat' || item.value === 'more') {
      return children;
    }
    return <DockMiddleTabGestureWrapper tabId={item.value}>{children}</DockMiddleTabGestureWrapper>;
  }, []);

  return (
    <BottomTabBar
      containerRef={rowRef}
      interactive={isDockVisible}
      items={items}
      onLayout={onLayout}
      onValueChange={onSelectDestination}
      renderItemWrapper={renderItemWrapper}
      suppressIndicator={Boolean(dragState)}
      testID="floating-nav"
      value={activeDockTab}
    />
  );
}

function FloatingNavDockContent() {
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

  const reducedMotion = useLiveReducedMotion();
  const dockVisibility = useSharedValue(isDockVisible ? 1 : 0);
  const didMountVisibilityRef = useRef(false);

  useEffect(() => {
    if (!didMountVisibilityRef.current) {
      didMountVisibilityRef.current = true;
      return;
    }
    const target = isDockVisible ? 1 : 0;
    dockVisibility.set(
      reducedMotion
        ? target
        : withTiming(target, { ...navChromeTimingConfig, reduceMotion: ReduceMotion.Never }),
    );
  }, [dockVisibility, isDockVisible, reducedMotion]);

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

  if (isOnboardingBlocking || shellMode !== 'compact-dock') {
    return null;
  }

  const bottomPadding = resolveFloatingDockBottomPadding(insets.bottom, Platform?.OS ?? 'ios');
  const trayFillClassName =
    dragState?.overDock && preview.canDrop
      ? 'bg-secondary/25'
      : dragState?.overDock && preview.isFull
        ? 'bg-secondary/50'
        : dragState?.source === 'more'
          ? 'bg-secondary/10'
          : '';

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
      <NavDragStatusPill
        containerClassName="items-center"
        dragState={dragState}
        pillTestID="floating-dock-status-pill"
        preview={preview}
        style={{ bottom: 60 + bottomPadding, left: 16, position: 'absolute', right: 16 }}
      />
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
        {Platform?.OS === 'ios' ? (
          <IosDockTabBar
            activeDockTab={activeDockTab}
            dragState={dragState}
            foregroundColor={foregroundColor}
            isDockVisible={isDockVisible}
            mutedForegroundColor={mutedForegroundColor}
            onLayout={handleRowLayout}
            onSelectDestination={navigateToDestination}
            pinnedTabs={pinnedTabs}
            preview={preview}
            rowRef={rowRef}
          />
        ) : (
          <View
            ref={rowRef}
            className="flex-row items-center justify-center gap-2 px-6"
            onLayout={handleRowLayout}
            pointerEvents={isDockVisible ? 'auto' : 'none'}
            testID="floating-nav-row"
          >
            <NavTabStrip
              activeDockTab={activeDockTab}
              dragState={dragState}
              foregroundColor={foregroundColor}
              mutedForegroundColor={mutedForegroundColor}
              onSelectDestination={navigateToDestination}
              orientation="horizontal"
              pinnedTabs={pinnedTabs}
              preview={preview}
              rippleColor={rippleColor}
              testIDPrefix="floating-nav"
            />
          </View>
        )}
      </View>
    </Animated.View>
  );
}

/** Bottom floating navigation dock for compact windows across iOS, Android, and Web. */
export function FloatingNavDock() {
  return <FloatingNavDockContent />;
}
