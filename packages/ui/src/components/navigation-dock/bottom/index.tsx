import { BottomTabBar, type BottomTabBarItem } from '@ui/components/bottom-tab-bar';
import { Surface } from '@ui/components/surface';
import { resolveFloatingDockBottomPadding } from '@ui/layout/dock-metrics';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { type ReactNode, type RefObject, useCallback, useMemo, useRef } from 'react';
import { type LayoutChangeEvent, Platform, View, type ViewInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DockFade } from '../dock-fade';
import { NavDragStatusPill, NavTabStrip } from '../tab-strip';
import type { DockTabs, NavigationDockProps } from '../types';
import { useDockVisibility, useMeasureNavBounds } from '../use-dock-visibility';

const DOCK_TRAY_STYLE = {
  bottom: -6,
  left: 12,
  position: 'absolute',
  right: 12,
  top: -6,
} as const;

const trayFill = {
  accepted: 'bg-secondary/25',
  full: 'bg-secondary/50',
  candidate: 'bg-secondary/10',
  idle: '',
} as const;

type NativeDockTabBarProps<Id extends string> = DockTabs<Id> & {
  foregroundColor: string;
  navigationPending?: boolean;
  visible: boolean;
  mutedForegroundColor: string;
  onLayout: (event: LayoutChangeEvent) => void;
  rowRef: RefObject<ViewInstance | null>;
};

function NativeDockTabBar<Id extends string>({
  value,
  drag,
  foregroundColor,
  navigationPending,
  visible,
  mutedForegroundColor,
  onLayout,
  onValueChange,
  items,
  wrapItem,
  rowRef,
}: NativeDockTabBarProps<Id>) {
  const tabs = useMemo<BottomTabBarItem<Id>[]>(
    () =>
      items.map(({ accessibilityLabel, value, state, renderIcon }) => ({
        accessibilityLabel,
        detached: state === 'detached',
        isPreview: state === 'insert',
        renderIcon: ({ isActive }) => {
          const filled = isActive || state === 'insert' || state === 'move';
          return renderIcon({
            color: filled ? foregroundColor : mutedForegroundColor,
            filled,
            size: 24,
            strokeWidth: 2,
          });
        },
        testID: `floating-nav-tab-${value}`,
        value,
      })),
    [foregroundColor, mutedForegroundColor, items],
  );

  const renderItemWrapper = useCallback(
    (item: BottomTabBarItem<Id>, children: ReactNode) =>
      wrapItem ? wrapItem(item.value, children) : children,
    [wrapItem],
  );

  return (
    <BottomTabBar
      containerRef={rowRef}
      interactive={visible}
      items={tabs}
      navigationPending={navigationPending}
      onLayout={onLayout}
      onValueChange={onValueChange}
      renderItemWrapper={renderItemWrapper}
      suppressIndicator={Boolean(drag)}
      testID="floating-nav"
      value={value}
    />
  );
}

type BottomDockProps<Id extends string> = NavigationDockProps<Id> & {
  enabled: boolean;
  navigationPending?: boolean;
  surface?: 'default' | 'chat';
  onHeightChange: (height: number) => void;
};

/** Keep visibility separate from eligibility so a pushed route can fade a mounted dock. */
export function BottomDock<Id extends string>({
  enabled,
  navigationPending,
  surface,
  onHeightChange,
  atRoot,
  visible,
  onBoundsChange,
  ...tabs
}: BottomDockProps<Id>) {
  const insets = useSafeAreaInsets();
  const isChatSurface = surface === 'chat';
  const { drag, items } = tabs;
  const [foregroundColor, mutedForegroundColor, rippleColor] = useThemeColor([
    'foreground',
    'muted-foreground',
    'secondary',
  ]);

  const rowRef = useRef<ViewInstance>(null);
  const animatedContainerStyle = useDockVisibility(visible, 'horizontal');
  const measureDockBounds = useMeasureNavBounds(
    rowRef,
    visible && enabled && atRoot,
    items.filter((item) => item.state !== 'detached').length,
    Boolean(drag),
    onBoundsChange,
  );

  const handleRowLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      onHeightChange(event.nativeEvent.layout.height);
      measureDockBounds();
    },
    [measureDockBounds, onHeightChange],
  );

  if (!enabled) {
    return null;
  }

  const bottomPadding = resolveFloatingDockBottomPadding(insets.bottom, Platform?.OS ?? 'ios');

  return (
    <Animated.View
      accessibilityElementsHidden={!visible}
      accessibilityRole="tablist"
      className="absolute right-0 bottom-0 left-0 z-20"
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'box-none' : 'none'}
      style={[animatedContainerStyle, { paddingBottom: bottomPadding }]}
      testID="floating-nav-dock"
    >
      <DockFade chat={isChatSurface} />
      <NavDragStatusPill
        status={drag?.status}
        containerClassName="items-center"
        pillTestID="floating-dock-status-pill"
        style={{ bottom: 60 + bottomPadding, left: 16, position: 'absolute', right: 16 }}
      />
      <View className="relative" pointerEvents="box-none">
        {drag ? (
          <View pointerEvents="none" style={DOCK_TRAY_STYLE}>
            <Surface shape="pill">
              <View
                className={`h-14 w-full rounded-full ${trayFill[drag.tray]}`}
                testID="floating-dock-drop-tray"
              />
            </Surface>
          </View>
        ) : null}
        {Platform?.OS === 'ios' || Platform?.OS === 'android' ? (
          <NativeDockTabBar
            {...tabs}
            foregroundColor={foregroundColor}
            navigationPending={navigationPending}
            visible={visible}
            mutedForegroundColor={mutedForegroundColor}
            onLayout={handleRowLayout}
            rowRef={rowRef}
          />
        ) : (
          <View
            ref={rowRef}
            className="flex-row items-center justify-center gap-2 px-6"
            onLayout={handleRowLayout}
            pointerEvents={visible ? 'auto' : 'none'}
            testID="floating-nav-row"
          >
            <NavTabStrip
              {...tabs}
              foregroundColor={foregroundColor}
              mutedForegroundColor={mutedForegroundColor}
              orientation="horizontal"
              rippleColor={rippleColor}
            />
          </View>
        )}
      </View>
    </Animated.View>
  );
}
