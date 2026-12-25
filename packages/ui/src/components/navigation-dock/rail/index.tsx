import { useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dockMetrics } from '../../../layout/dock-metrics';
import { useThemeColor } from '../../../utils/use-theme-color';
import { Surface } from '../../surface';
import { NavDragStatusPill, NavTabStrip } from '../tab-strip';
import type { NavigationDockProps } from '../types';
import { useDockVisibility, useMeasureNavBounds } from '../use-dock-visibility';

/**
 * Transparent trailing vertical rail overlay for foldable screens whose OS system bar runs down
 * the trailing edge, leaving top native toolbar actions visible above the bottom glass capsule.
 */
export function DockRail<Id extends string>({
  atRoot,
  visible,
  onBoundsChange,
  ...tabs
}: NavigationDockProps<Id>) {
  const outerInsets = useSafeAreaInsets();
  const { drag, items } = tabs;
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);
  const capsuleRef = useRef<ViewInstance>(null);

  const animatedCapsuleStyle = useDockVisibility(visible, 'vertical');
  const measureCapsuleBounds = useMeasureNavBounds(
    capsuleRef,
    visible && atRoot,
    items.filter((item) => item.state !== 'detached').length,
    Boolean(drag),
    onBoundsChange,
  );
  const railWidth = outerInsets.right > 0 ? outerInsets.right : dockMetrics.VERTICAL_RAIL_WIDTH;
  const bottomPadding = Math.max(outerInsets.bottom, 18);

  return (
    <View
      accessibilityElementsHidden={!visible}
      accessibilityRole="tablist"
      className="absolute top-0 right-0 bottom-0 z-20"
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'box-none' : 'none'}
      style={{ width: railWidth }}
      testID="vertical-nav-rail"
    >
      <View
        className="bg-sidebar-border absolute top-0 bottom-0 left-0"
        pointerEvents="none"
        style={
          visible
            ? { width: StyleSheet.hairlineWidth }
            : { opacity: 0, width: StyleSheet.hairlineWidth }
        }
        testID="vertical-nav-rail-divider"
      />
      <NavDragStatusPill
        status={drag?.status}
        pillTestID="vertical-rail-status-pill"
        style={{ bottom: bottomPadding + 8, position: 'absolute', right: railWidth + 10 }}
      />
      <Animated.View
        className="items-center"
        pointerEvents={visible ? 'box-none' : 'none'}
        style={[
          { bottom: bottomPadding, left: 0, position: 'absolute', right: 0 },
          animatedCapsuleStyle,
        ]}
      >
        <Surface interactive shape="pill" tone="chrome">
          <View
            ref={capsuleRef}
            className="items-center gap-1 p-1"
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
      </Animated.View>
    </View>
  );
}
