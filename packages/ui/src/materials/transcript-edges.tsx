import { use, useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { useLiveReducedTransparency } from '../transparency-preferences';
import { useThemeColor } from '../utils/use-theme-color';
import { ConversationPhotoContext } from './conversation-photo';
import { EdgeScrim } from './edge-scrim';
import { supportsLiquidGlass } from './glass-capability';

const GRADIENT_START = { x: 0.5, y: 0 } as const;
const GRADIENT_END = { x: 0.5, y: 1 } as const;
const TOP_SCRIM_FADE_TAIL = 18;
const BOTTOM_COMPOSER_TOP_OVERLAP = 8;

export type TranscriptEdgesProps = {
  topTestID?: string;
  bottomTestID?: string;
  /** Height of the floating bottom composer/tab chrome; undefined hides the bottom guard. */
  bottomAccessoryHeight?: SharedValue<number>;
  /**
   * Optional full top header inset (status bar + floating header row). Omit when the header
   * owns the top optical edge directly (such as `Toolbar.Overlay` + `ProgressiveBlur`).
   */
  contentTopInset?: number;
  /** Status bar safe-area inset so scrolled content stays solid behind status text. */
  statusBarInset?: number;
};

/**
 * Theme-aware top and bottom scrims over the scrolling transcript so content dissolves
 * cleanly behind floating chrome and never bleeds through the gap between the floating
 * composer capsule and bottom tab bar.
 */
export function TranscriptEdges(props: TranscriptEdgesProps) {
  const reducedTransparency = useLiveReducedTransparency();
  // On iOS 26+ Liquid Glass, native UIScrollEdgeEffect and floating glass chrome handle edge
  // legibility directly without synthetic gradient/progressive-blur overlays.
  if (Platform.OS === 'ios' && supportsLiquidGlass() && !reducedTransparency) {
    return null;
  }
  const hasTop = (props.contentTopInset ?? 0) > 0;
  if (!hasTop && !props.bottomAccessoryHeight) {
    return null;
  }
  return <TranscriptEdgesContent {...props} />;
}

function TranscriptEdgesContent({
  topTestID,
  bottomTestID,
  bottomAccessoryHeight,
  contentTopInset = 0,
  statusBarInset = 0,
}: TranscriptEdgesProps) {
  const hasPhoto = use(ConversationPhotoContext);
  const { width } = useWindowDimensions();
  const background = useThemeColor('chat-background');
  const { backgroundColor: resolvedMid } = useResolveClassNames('bg-chat-background/75');
  const { backgroundColor: resolvedClear } = useResolveClassNames('bg-chat-background/0');
  const midBackground = typeof resolvedMid === 'string' ? resolvedMid : background;
  const clearBackground = typeof resolvedClear === 'string' ? resolvedClear : 'transparent';

  // Keep the status bar and floating header pill row solidly veiled, then dissolve
  // across the breathing room above the first message so no hard horizontal edge appears.
  const topScrimHeight = contentTopInset > 0 ? contentTopInset + TOP_SCRIM_FADE_TAIL : 0;
  const topSolidEndPx = Math.max(statusBarInset + 6, contentTopInset - 16);
  const topSolidStop =
    topScrimHeight > 0 ? Math.min(0.78, Math.max(0.45, topSolidEndPx / topScrimHeight)) : 0.65;
  const topMidStop =
    topScrimHeight > 0
      ? Math.min(0.9, Math.max(topSolidStop + 0.08, (contentTopInset - 2) / topScrimHeight))
      : 0.84;
  const topColors = useMemo(
    () => [background, background, midBackground, clearBackground] as const,
    [background, midBackground, clearBackground],
  );
  const topLocations = useMemo(
    () => [0, topSolidStop, topMidStop, 1] as const,
    [topSolidStop, topMidStop],
  );
  const bottomColors = useMemo(
    () => [clearBackground, background] as const,
    [background, clearBackground],
  );

  const bottomScrimStyle = useAnimatedStyle(() => {
    const rawHeight = bottomAccessoryHeight?.get() ?? 0;
    const height = Math.max(0, rawHeight - BOTTOM_COMPOSER_TOP_OVERLAP);
    return {
      transform: [{ translateY: height > 0 ? -height : 0 }],
      opacity: height > 0 ? 1 : 0,
    };
  });

  return (
    <>
      {topScrimHeight > 0 ? (
        <View
          pointerEvents="none"
          style={[styles.topScrim, { height: topScrimHeight }]}
          testID={topTestID}
        >
          <EdgeScrim
            colors={topColors}
            end={GRADIENT_END}
            locations={topLocations}
            pointerEvents="none"
            start={GRADIENT_START}
            style={StyleSheet.absoluteFill}
          />
        </View>
      ) : null}
      {bottomAccessoryHeight ? (
        // Extend the fade past the reading column so the canvas has no vertical seams.
        <View
          className="absolute inset-y-0 self-center overflow-hidden"
          style={{ width: hasPhoto ? width : '100%' }}
          pointerEvents="none"
        >
          <Animated.View
            pointerEvents="none"
            style={[styles.bottomScrim, bottomScrimStyle]}
            testID={bottomTestID}
          >
            <View pointerEvents="none" className={hasPhoto ? 'h-14' : 'h-7'}>
              <EdgeScrim
                colors={bottomColors}
                end={GRADIENT_END}
                pointerEvents="none"
                start={GRADIENT_START}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <View className="flex-1 bg-chat-background" pointerEvents="none" />
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  bottomScrim: {
    top: '100%',
    height: '100%',
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
  },
  topScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
