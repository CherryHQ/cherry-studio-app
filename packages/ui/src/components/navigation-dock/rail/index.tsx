import { memo, type PropsWithChildren, use, useRef } from 'react';
import {
  I18nManager,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewProps,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../../haptics';
import { dockMetrics } from '../../../layout/dock-metrics';
import { NavigationReadingContext } from '../../../layout/reading-dock';
import { useVerticalBarRegion } from '../../../layout/system-bar';
import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { useThemeColor } from '../../../utils/use-theme-color';
import { ActionMenu } from '../../menu/action-menu';
import { Surface } from '../../surface';
import { NavDragStatusPill, NavTabStrip } from '../tab-strip';
import type { DockTabs, NavigationDockProps } from '../types';
import { useDockVisibility, useMeasureNavBounds } from '../use-dock-visibility';

// Each 44pt target has a 4pt gap to the next one and 2pt of glass at either end.
const SLOT_HEIGHT = 48;
const MENU_HEIGHT = 44;
const TOOLBAR_HEIGHT = 2 * toolbarMetrics.rowHeight;

function AdaptiveRail<Id extends string>({
  children,
  availableHeight,
  bottom,
  dragging,
  items,
  value,
  onValueChange,
  foregroundColor,
}: PropsWithChildren<
  Pick<DockTabs<Id>, 'items' | 'value' | 'onValueChange'> & {
    foregroundColor: string;
    availableHeight: number;
    bottom: number;
    dragging: boolean;
  }
>) {
  const reading = use(NavigationReadingContext);
  const { height, progress } = useReanimatedKeyboardAnimation();
  const reducedMotion = useLiveReducedMotion();
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  const active = items[activeIndex];
  // Reserve the two native toolbar slots above the capsule. Never detach a live drag.
  const constrained = availableHeight < items.length * SLOT_HEIGHT + TOOLBAR_HEIGHT;
  const minimized = useDerivedValue(() => !dragging && (constrained || height.get() < 0));
  const stripProps = useAnimatedProps<ViewProps>(() => ({
    accessibilityElementsHidden: minimized.get(),
    pointerEvents: minimized.get() ? 'none' : 'auto',
  }));
  const menuProps = useAnimatedProps<ViewProps>(() => ({
    accessibilityElementsHidden: !minimized.get(),
    pointerEvents: minimized.get() ? 'auto' : 'none',
  }));
  const stripStyle = useAnimatedStyle(() => ({ opacity: minimized.get() ? 0 : 1 }));
  const travel = reducedMotion || constrained ? 0 : (items.length - 1 - activeIndex) * SLOT_HEIGHT;
  const menuStyle = useAnimatedStyle(() => {
    const distanceToKeyboard = height.get() + bottom;
    // In short landscape windows give up the gap before shrinking a 44pt target.
    const remaining = availableHeight + distanceToKeyboard - TOOLBAR_HEIGHT - MENU_HEIGHT;
    const gap = Math.max(1, Math.min(8, remaining / 2));
    return {
      opacity: minimized.get() ? 1 : 0,
      transform: [
        { translateY: Math.min(0, distanceToKeyboard - gap) - travel * (1 - progress.get()) },
      ],
    };
  });
  if (!active) return null;

  return (
    <>
      <Animated.View animatedProps={stripProps} style={stripStyle}>
        {children}
      </Animated.View>
      <Animated.View animatedProps={menuProps} className="absolute bottom-0" style={menuStyle}>
        <Surface interactive shape="pill" tone="chrome">
          <ActionMenu
            items={items.map((item) => ({
              id: item.value,
              checked: item.value === value,
              label: item.accessibilityLabel,
              onPress: () => {
                if (item.value !== value) haptics.selection();
                onValueChange(item.value);
              },
            }))}
          >
            <View
              accessible
              accessibilityLabel={reading?.expandLabel ?? active.accessibilityLabel}
              accessibilityValue={{ text: active.accessibilityLabel }}
              accessibilityRole="button"
              className="bg-secondary-active h-11 w-11 items-center justify-center rounded-full"
              testID="vertical-rail-menu"
            >
              {active.renderIcon({ color: foregroundColor, filled: true, size: 22 })}
            </View>
          </ActionMenu>
        </Surface>
      </Animated.View>
    </>
  );
}

/** Keep the glass below the native toolbar, in the bar region of this window. */
function DockRailView<Id extends string>({
  atRoot,
  visible,
  onBoundsChange,
  ...tabs
}: NavigationDockProps<Id>) {
  const outerInsets = useSafeAreaInsets();
  const bar = useVerticalBarRegion();
  const onLeft = bar?.side === 'left';
  const atStart = onLeft !== I18nManager.isRTL;
  const edge = atStart ? 'start' : 'end';
  const { drag, items } = tabs;
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);
  const capsuleRef = useRef<ViewInstance>(null);

  const { height } = useWindowDimensions();
  const tabCount = items.filter((item) => item.state !== 'detached').length;
  const inset = onLeft ? outerInsets.left : outerInsets.right;
  const railWidth = bar
    ? Math.max(inset, bar.width + bar.offset)
    : inset || dockMetrics.VERTICAL_RAIL_WIDTH;
  const bottomPadding = bar ? bar.bottom : Math.max(outerInsets.bottom, 18);
  const animatedCapsuleStyle = useDockVisibility(visible, onLeft ? 'vertical-left' : 'vertical');
  const measureCapsuleBounds = useMeasureNavBounds(
    capsuleRef,
    visible && atRoot,
    tabCount,
    Boolean(drag),
    onBoundsChange,
  );

  const strip = (
    <Surface interactive shape="pill" tone="chrome">
      <View
        ref={capsuleRef}
        className={bar ? 'items-center gap-1 p-0.5' : 'items-center gap-1 p-1'}
        onLayout={measureCapsuleBounds}
        pointerEvents={visible ? 'auto' : 'none'}
        testID="vertical-rail-capsule"
      >
        <NavTabStrip
          {...tabs}
          foregroundColor={foregroundColor}
          mutedForegroundColor={mutedForegroundColor}
          orientation="vertical"
        />
      </View>
    </Surface>
  );

  return (
    <View
      accessibilityElementsHidden={!visible}
      accessibilityRole="tablist"
      className="absolute top-0 bottom-0 z-20"
      onLayout={measureCapsuleBounds}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'box-none' : 'none'}
      style={{ [edge]: 0, width: railWidth }}
      testID="vertical-nav-rail"
    >
      <View
        className="bg-sidebar-border absolute top-0 bottom-0"
        pointerEvents="none"
        style={{
          [atStart ? 'end' : 'start']: 0,
          opacity: visible ? 1 : 0,
          width: StyleSheet.hairlineWidth,
        }}
        testID="vertical-nav-rail-divider"
      />
      <NavDragStatusPill
        status={drag?.status}
        pillTestID="vertical-rail-status-pill"
        style={{ bottom: bottomPadding + 8, position: 'absolute', [edge]: railWidth + 10 }}
      />
      <Animated.View
        className="absolute items-center"
        pointerEvents={visible ? 'box-none' : 'none'}
        style={[
          { bottom: bottomPadding, [edge]: bar?.offset ?? 0, width: bar?.width ?? railWidth },
          animatedCapsuleStyle,
        ]}
      >
        {bar ? (
          <AdaptiveRail
            availableHeight={height - bar.top - bar.bottom}
            bottom={bottomPadding}
            dragging={Boolean(drag)}
            items={items}
            value={tabs.value}
            onValueChange={tabs.onValueChange}
            foregroundColor={foregroundColor}
          >
            {strip}
          </AdaptiveRail>
        ) : (
          strip
        )}
      </Animated.View>
    </View>
  );
}

export const DockRail = memo(DockRailView) as typeof DockRailView;
