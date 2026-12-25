import { Platform, StyleSheet, View } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { ProgressiveBlur } from '../../components/progressive-blur';
import { useThemeColor } from '../../utils/use-theme-color';
import { EdgeScrim } from '../edge-scrim';
import { getSidebarSurface } from '../sidebar-surface';

/**
 * Systems without the native toolbar's shared glass surface need this fallback.
 * On iOS < 26, `ProgressiveBlur` renders a clean semantic eased gradient (zero synthetic
 * `BlurView` overlays) so the transparent native toolbar stays legible over scrolling content.
 */
function Toolbar() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <ProgressiveBlur
        edge="top"
        surface="chat-background"
        testID="chat-header-frosted-backdrop"
        tintStrength="regular"
      />
    </View>
  );
}

/**
 * Edge guard behind floating preview controls inside a `ProgressiveBlur.Scope`.
 * On iOS 26+, `ProgressiveBlur` yields to `ProgressiveBlur.EdgeContainer`'s native UIKit
 * `UIScrollEdgeEffect`; on Android API 31+, it renders GPU `LiquidEdgeBlurView`; on older OS
 * versions, it renders a clean semantic eased surface gradient.
 */
function Controls({ height }: { height: number }) {
  const { theme } = useUniwind();
  const edgeSurface = theme === 'dark' ? 'popover' : 'background';

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}
    >
      <ProgressiveBlur edge="bottom" surface={edgeSurface} tintStrength="subtle" />
    </View>
  );
}

function Sidebar({
  edge,
  fadeHeight,
  height,
}: {
  edge: 'top' | 'bottom';
  fadeHeight: number;
  height: number;
}) {
  const { theme } = useUniwind();
  const surface = getSidebarSurface(theme);
  const surfaceColor = useThemeColor(surface.token);
  const { backgroundColor: transparentSurfaceColor } = useResolveClassNames(
    surface.transparentClassName,
  );
  if (height <= 0) return null;
  const fade = Math.min(height, Math.max(0, fadeHeight));
  // iOS needs the surface RGB at zero alpha to avoid interpolating through black.
  const fadeStartColor =
    Platform.OS === 'ios' ? (transparentSurfaceColor ?? 'transparent') : 'transparent';

  if (edge === 'top')
    return (
      <EdgeScrim
        colors={[surfaceColor, surfaceColor, transparentSurfaceColor ?? 'transparent']}
        locations={[0, (height - fade) / height, 1]}
        pointerEvents="none"
        style={{ height }}
      />
    );
  return (
    <View className="absolute right-0 bottom-0 left-0" pointerEvents="none" style={{ height }}>
      <EdgeScrim
        colors={[fadeStartColor, surfaceColor, surfaceColor]}
        locations={[0, fade / height, 1]}
        pointerEvents="auto"
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

function Media({ topInset, bottomInset }: { topInset: number; bottomInset: number }) {
  const { backgroundColor: topScrimColor } = useResolveClassNames('bg-constant-black/55');
  const { backgroundColor: bottomScrimColor } = useResolveClassNames('bg-constant-black/30');
  const { backgroundColor: clearScrimColor } = useResolveClassNames('bg-constant-black/0');
  return (
    <>
      <EdgeScrim
        colors={[topScrimColor ?? 'transparent', clearScrimColor ?? 'transparent']}
        pointerEvents="none"
        style={[styles.topEdgeScrim, { height: topInset + 72 }]}
      />
      <EdgeScrim
        colors={[clearScrimColor ?? 'transparent', bottomScrimColor ?? 'transparent']}
        pointerEvents="none"
        style={[styles.bottomEdgeScrim, { height: Math.max(bottomInset, 16) + 120 }]}
      />
    </>
  );
}

function FoldedCard({ bodyHeight }: { bodyHeight: number }) {
  const FADE_HEIGHT = 48;
  const cardColor = useThemeColor('card');
  const { backgroundColor: transparentCardColor } = useResolveClassNames('bg-card/0');
  return (
    <EdgeScrim
      colors={[transparentCardColor ?? 'transparent', cardColor]}
      pointerEvents="auto"
      style={{
        bottom: 0,
        height: Math.min(FADE_HEIGHT, bodyHeight),
        left: 0,
        position: 'absolute',
        right: 0,
      }}
    />
  );
}

export const EdgeGuard = { Toolbar, Controls, Sidebar, Media, FoldedCard };
const styles = StyleSheet.create({
  bottomEdgeScrim: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  topEdgeScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
