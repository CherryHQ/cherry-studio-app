import { Platform, StyleSheet, View } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { ProgressiveBlur, type ProgressiveBlurProps } from '../components/progressive-blur';
import { useThemeColor } from '../utils/use-theme-color';
import { EdgeScrim } from './edge-scrim';
import { getSidebarSurface } from './sidebar-surface';
const LEGACY_HEADER_BLUR_BANDS = [{ ratio: 1, intensity: 16 }] as const;
const CONTROLS_BLUR_BANDS = [
  { ratio: 1, intensity: 1 },
  { ratio: 0.72, intensity: 3 },
  { ratio: 0.46, intensity: 6 },
  { ratio: 0.22, intensity: 9 },
] as const;

/**
 * Systems without the native toolbar's shared glass surface need this fallback.
 * Keep the native toolbar items, with a thin blur and a fading tint behind them so
 * the header remains legible while the message list can still scroll beneath it.
 */
function Toolbar() {
  const { backgroundColor: cardTint } = useResolveClassNames('bg-card/70');
  const { backgroundColor: cardClear } = useResolveClassNames('bg-card/0');
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <ProgressiveBlur edge="top" iosBands={LEGACY_HEADER_BLUR_BANDS} />
      <EdgeScrim
        colors={[cardTint ?? 'transparent', cardTint ?? 'transparent', cardClear ?? 'transparent']}
        locations={[0, 0.62, 1]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

function Controls({
  blurTarget,
  height,
}: {
  blurTarget: ProgressiveBlurProps['blurTarget'];
  height: number;
}) {
  const { theme } = useUniwind();
  const surface = useThemeColor(theme === 'dark' ? 'popover' : 'background');
  const { backgroundColor: clearSurface } = useResolveClassNames(
    theme === 'dark' ? 'bg-popover/0' : 'bg-background/0',
  );

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}
    >
      <ProgressiveBlur blurTarget={blurTarget} edge="bottom" iosBands={CONTROLS_BLUR_BANDS} />
      <EdgeScrim
        colors={[clearSurface ?? 'transparent', surface, surface]}
        locations={[0, 0.72, 1]}
        pointerEvents="auto"
        style={[StyleSheet.absoluteFill, { opacity: 0.35 }]}
      />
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
  const { backgroundColor: bottomScrimColor } = useResolveClassNames('bg-constant-black/65');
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
        style={[styles.bottomEdgeScrim, { height: Math.max(bottomInset, 16) + 168 }]}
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
