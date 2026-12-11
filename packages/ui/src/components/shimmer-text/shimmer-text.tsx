import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { type ReactElement, useEffect, useState } from 'react';
import { StyleSheet, Text, type TextProps, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { shimmerTextMotion } from '../../motion';
import { useAmbientMotion } from '../../motion-preferences';
import { cn } from '../../utils/cn';

const MINIMUM_BAND_WIDTH = 44;
const BAND_WIDTH_RATIO = 0.4;
const GRADIENT_END = { x: 1, y: 0.5 } as const;
const GRADIENT_LOCATIONS = [0, 0.5, 1] as const;
const GRADIENT_START = { x: 0, y: 0.5 } as const;

export type ShimmerTextProps = Omit<TextProps, 'children'> &
  Readonly<{
    /** Runs the shimmer while true and shows the base text otherwise. */
    active?: boolean;
    children: string;
  }>;

/** Text with a token-colored highlight sweeping through its glyphs. */
export function ShimmerText({
  active = true,
  children,
  className,
  numberOfLines,
  onLayout,
  style,
  ...props
}: ShimmerTextProps) {
  const [textWidth, setTextWidth] = useState(0);
  const isAnimating = useAmbientMotion(active && textWidth > 0);

  const baseTextClassName = cn(
    className,
    isAnimating ? 'text-muted-foreground' : 'text-foreground',
  );

  return (
    <View className="relative self-start">
      <Text
        {...props}
        className={baseTextClassName}
        numberOfLines={numberOfLines}
        onLayout={(event) => {
          setTextWidth(event.nativeEvent.layout.width);
          onLayout?.(event);
        }}
        style={style}
      >
        {children}
      </Text>
      {isAnimating ? (
        <ShimmerHighlight
          maskElement={
            <Text
              className={cn(className, 'text-foreground')}
              numberOfLines={numberOfLines}
              style={style}
            >
              {children}
            </Text>
          }
          textWidth={textWidth}
        />
      ) : null}
    </View>
  );
}

function ShimmerHighlight({
  maskElement,
  textWidth,
}: {
  maskElement: ReactElement;
  textWidth: number;
}) {
  const { color: highlightColor } = useResolveClassNames('text-foreground');
  const { color: clearHighlightColor } = useResolveClassNames('text-foreground/0');
  const bandWidth = Math.max(MINIMUM_BAND_WIDTH, textWidth * BAND_WIDTH_RATIO);
  const translateX = useSharedValue(-bandWidth);

  useEffect(() => {
    translateX.set(-bandWidth);
    translateX.set(
      withRepeat(
        withTiming(textWidth, shimmerTextMotion),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      ),
    );
    return () => cancelAnimation(translateX);
  }, [bandWidth, textWidth, translateX]);

  const bandStyle = useAnimatedStyle(
    () => ({ transform: [{ translateX: translateX.get() }] }),
    [translateX],
  );

  if (highlightColor == null || clearHighlightColor == null) return null;

  return (
    <MaskedView
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      maskElement={maskElement}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      <Animated.View style={[styles.band, { width: bandWidth }, bandStyle]}>
        <LinearGradient
          colors={[clearHighlightColor, highlightColor, clearHighlightColor]}
          end={GRADIENT_END}
          locations={GRADIENT_LOCATIONS}
          start={GRADIENT_START}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </MaskedView>
  );
}

const styles = StyleSheet.create({
  band: {
    bottom: 0,
    position: 'absolute',
    top: 0,
  },
});
