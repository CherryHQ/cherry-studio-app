import { useTactilePress } from '@ui/components/button/use-tactile-press';
import { Surface } from '@ui/components/surface';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { avatarMetrics } from '@ui/layout/avatar-metrics';
import { pressMotion } from '@ui/motion/tokens';
import { createContext, type ReactNode, use, useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

const NAME_PILL_HIT_SLOP = 6;

export type AvatarStackContextValue = {
  handlePressIn: () => void;
  handlePressOut: () => void;
};

export const AvatarStackContext = createContext<AvatarStackContextValue | null>(null);

export type AvatarNamePillProps = {
  /** Overrides the default accessible label (which defaults to the trimmed `name`). */
  accessibilityLabel?: string;
  /** Optional host-measured width budget; defaults to `avatarMetrics.namePill.maxWidth`. */
  maxWidth?: number;
  /** Display name shown centered on a single line inside the floating glass capsule. */
  name: string;
  /** Optional press handler; renders as an interactive glass button when provided. */
  onPress?: () => void;
  testID?: string;
};

export type AvatarNamePillStackProps = {
  /** Primary avatar element (such as `AvatarMirror`) layered in front of the name pill. */
  avatar: ReactNode;
  /** Floating name pill element tucked upward behind the avatar's lower edge. */
  children?: ReactNode;
  /** External pressed state (e.g. from an iOS navigation-bar hit proxy) to drive unified press scale. */
  pressed?: boolean;
};

/**
 * Floating Liquid Glass name capsule paired beneath an `AvatarMirror` (Muse-aligned geometry).
 * Uses `Surface tone="chrome"` (`GlassView` on iOS 26+, GPU `LiquidGlassSurfaceView` inside
 * `ProgressiveBlur.Scope` on Android API 31+, and semantic card chrome elsewhere) with soft
 * downward elevation and optically centered Semibold typography.
 */
function AvatarNamePillRoot({
  accessibilityLabel,
  maxWidth,
  name,
  onPress,
  testID,
}: AvatarNamePillProps) {
  const stack = use(AvatarStackContext);
  const trimmedName = name.trim();
  if (!trimmedName) {
    return null;
  }

  const resolvedAccessibilityLabel = accessibilityLabel ?? trimmedName;
  const boundsStyle = maxWidth === undefined ? styles.defaultBounds : { maxWidth };

  const pillBody = (
    <View className="max-w-full rounded-full shadow-md shadow-constant-black/10 dark:shadow-constant-black/45">
      <Surface interactive={Boolean(onPress)} shape="pill" style={styles.surface} tone="chrome">
        <View className="items-center justify-center px-4 pt-3 pb-2" style={styles.content}>
          <Text
            className="max-w-full text-center font-semibold text-sm tracking-tight text-foreground"
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.2}
            numberOfLines={1}
            style={styles.label}
          >
            {trimmedName}
          </Text>
        </View>
      </Surface>
    </View>
  );

  if (onPress) {
    if (stack) {
      return (
        <Pressable
          accessible
          accessibilityLabel={resolvedAccessibilityLabel}
          accessibilityRole="button"
          className="max-w-full shrink self-center"
          hitSlop={NAME_PILL_HIT_SLOP}
          onPress={onPress}
          onPressIn={stack.handlePressIn}
          onPressOut={stack.handlePressOut}
          style={boundsStyle}
          testID={testID}
        >
          {pillBody}
        </Pressable>
      );
    }

    return (
      <TactilePressable
        accessible
        accessibilityLabel={resolvedAccessibilityLabel}
        accessibilityRole="button"
        className="max-w-full shrink self-center"
        contentClassName="max-w-full"
        hitSlop={NAME_PILL_HIT_SLOP}
        onPress={onPress}
        scaleTo={pressMotion.subtleScale}
        style={boundsStyle}
        testID={testID}
      >
        {pillBody}
      </TactilePressable>
    );
  }

  return (
    <View
      accessible
      accessibilityLabel={resolvedAccessibilityLabel}
      accessibilityRole="text"
      className="max-w-full shrink self-center"
      style={boundsStyle}
      testID={testID}
    >
      {pillBody}
    </View>
  );
}

function AvatarNamePillStack({ avatar, children, pressed = false }: AvatarNamePillStackProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });

  useEffect(() => {
    if (pressed) {
      handlePressIn();
    } else {
      handlePressOut();
    }
  }, [handlePressIn, handlePressOut, pressed]);

  const contextValue = useMemo(
    () => ({ handlePressIn, handlePressOut }),
    [handlePressIn, handlePressOut],
  );

  return (
    <AvatarStackContext value={contextValue}>
      <Animated.View className="items-center" pointerEvents="box-none" style={animatedStyle}>
        <View className="z-10" pointerEvents="box-none">
          {avatar}
        </View>
        {children ? (
          <View pointerEvents="box-none" style={styles.overlap}>
            {children}
          </View>
        ) : null}
      </Animated.View>
    </AvatarStackContext>
  );
}

export const AvatarNamePill = Object.assign(AvatarNamePillRoot, {
  Stack: AvatarNamePillStack,
});

const styles = StyleSheet.create({
  content: {
    maxWidth: '100%',
    minHeight: avatarMetrics.namePill.minHeight,
    minWidth: avatarMetrics.namePill.minWidth,
  },
  defaultBounds: {
    maxWidth: avatarMetrics.namePill.maxWidth,
  },
  label: {
    includeFontPadding: false,
  },
  overlap: {
    marginTop: -avatarMetrics.namePill.mirrorOverlap,
  },
  surface: {
    maxWidth: '100%',
  },
});
