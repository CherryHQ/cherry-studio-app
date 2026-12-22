import { memo, type ReactNode, useMemo } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

import { useThemeColor } from '../../utils/use-theme-color';

type KeepAliveTabRoute = { key: string };

type KeepAliveTabScreenProps = {
  baseScreenStyle: StyleProp<ViewStyle>;
  isFocused: boolean;
  render?: () => ReactNode;
  route: KeepAliveTabRoute;
};

function areKeepAliveTabScreenPropsEqual(
  prev: KeepAliveTabScreenProps,
  next: KeepAliveTabScreenProps,
) {
  if (prev.isFocused !== next.isFocused || prev.baseScreenStyle !== next.baseScreenStyle) {
    return false;
  }

  if (!prev.isFocused && !next.isFocused && prev.route === next.route) {
    return true;
  }

  return prev.render === next.render;
}

const KeepAliveTabScreen = memo(function KeepAliveTabScreen({
  baseScreenStyle,
  isFocused,
  render,
}: KeepAliveTabScreenProps) {
  return (
    <View
      accessibilityElementsHidden={!isFocused}
      collapsable={false}
      importantForAccessibility={isFocused ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isFocused ? 'auto' : 'none'}
      style={[
        StyleSheet.absoluteFill,
        baseScreenStyle,
        isFocused ? styles.focusedScene : styles.inactiveScene,
      ]}
    >
      {render?.()}
    </View>
  );
}, areKeepAliveTabScreenPropsEqual);

export type KeepAliveTabDeckProps = {
  /** Stable route objects in mount order. Unvisited tabs must be omitted. */
  routes: readonly KeepAliveTabRoute[];
  focusedKey: string;
  renderFor: (key: string) => (() => ReactNode) | undefined;
};

/**
 * Keeps visited tab scenes mounted with GPU-friendly `opacity: 0` hiding so switches avoid
 * Fragment detach/attach spikes, Yoga relayouts, hidden-tab overdraw, and `BottomTabView`
 * multi-pass re-renders.
 */
export function KeepAliveTabDeck({ focusedKey, renderFor, routes }: KeepAliveTabDeckProps) {
  const backgroundColor = useThemeColor('background');
  const baseScreenStyle = useMemo(() => ({ backgroundColor }), [backgroundColor]);

  return (
    <View style={[styles.container, baseScreenStyle]}>
      {routes.map((route) => (
        <KeepAliveTabScreen
          baseScreenStyle={baseScreenStyle}
          isFocused={route.key === focusedKey}
          key={route.key}
          render={renderFor(route.key)}
          route={route}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  focusedScene: { opacity: 1, zIndex: 1 },
  inactiveScene: { opacity: 0, zIndex: 0 },
});
