import { useLayoutEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useUniwind } from 'uniwind';

import { ContentStack } from '../../layout/content-stack';
import { getSidebarSurface } from '../../materials/sidebar-surface';
import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing } from '../../motion/tokens';
import { useThemeColor } from '../../utils/use-theme-color';
import { ProgressiveBlur } from '../progressive-blur';

export function DrawerColumn({ width, children }: { width?: number; children: ReactNode }) {
  const isVisible = width !== undefined;
  const [mounted, setMounted] = useState(isVisible);
  if (isVisible && !mounted) {
    setMounted(true);
  }
  const { theme } = useUniwind();
  const [backgroundColor, borderColor] = useThemeColor([
    getSidebarSurface(theme).token,
    'sidebar-border',
  ]);
  return (
    <View
      className="shrink-0 overflow-hidden"
      pointerEvents={isVisible ? 'auto' : 'none'}
      style={{
        backgroundColor,
        borderEndColor: borderColor,
        borderEndWidth: isVisible ? StyleSheet.hairlineWidth : 0,
        width: isVisible ? width : 0,
      }}
    >
      {mounted ? children : null}
    </View>
  );
}

/** Closing keeps the panel width stable and ignores late completions after a reopen. */
export function DrawerPanel({
  activeSearchWidth,
  hidden,
  foldGap,
  search,
  children,
  testID,
}: {
  activeSearchWidth?: number;
  hidden: boolean;
  foldGap: number;
  search?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const surfaceColor = useThemeColor(getSidebarSurface(theme).token);
  const isSearching = Boolean(search && activeSearchWidth !== undefined);
  const [closingSearchWidth, setClosingSearchWidth] = useState<number | undefined>(
    activeSearchWidth,
  );
  if (activeSearchWidth !== undefined && closingSearchWidth !== activeSearchWidth) {
    setClosingSearchWidth(activeSearchWidth);
  }
  const [isSearchVisible, setIsSearchVisible] = useState(isSearching);
  const reducedMotion = useLiveReducedMotion();
  const searchOpacity = useSharedValue(reducedMotion && isSearching ? 1 : 0);
  const searchOverlayStyle = useAnimatedStyle(() => ({ opacity: searchOpacity.get() }));

  // Keep the panel mounted for the fade only while it is still supplied and motion is enabled.
  if (isSearchVisible !== isSearching && (isSearching || !search || reducedMotion)) {
    setIsSearchVisible(isSearching);
  }

  useLayoutEffect(() => {
    if (reducedMotion || !isSearchVisible) {
      searchOpacity.set(isSearching ? 1 : 0);
      return;
    }
    if (isSearching) {
      searchOpacity.set(
        withTiming(1, {
          duration: duration.fast,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
      );
      return;
    }

    let current = true;
    const finishClose = () => {
      // Reopening can commit while the completion is queued on the React Native runtime.
      if (current) setIsSearchVisible(false);
    };
    searchOpacity.set(
      withTiming(
        0,
        { duration: duration.instant, easing: easing.settle, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) scheduleOnRN(finishClose);
        },
      ),
    );
    return () => {
      current = false;
    };
  }, [isSearching, isSearchVisible, reducedMotion, searchOpacity]);

  return (
    <View
      accessibilityElementsHidden={hidden}
      className="flex-1"
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={{ marginEnd: foldGap }}
      testID={testID}
    >
      {/* Search covers the sidebar instead of replacing it, so its list keeps its place. */}
      <ProgressiveBlur.Scope enabled={!hidden}>
        <ContentStack
          accessibilityElementsHidden={isSearching}
          size="fill"
          importantForAccessibility={isSearching ? 'no-hide-descendants' : 'auto'}
        >
          {children}
        </ContentStack>
      </ProgressiveBlur.Scope>
      {isSearchVisible && search ? (
        <Animated.View
          accessibilityElementsHidden={!isSearching}
          className="absolute inset-0"
          importantForAccessibility={isSearching ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isSearching ? 'auto' : 'none'}
          style={[{ backgroundColor: surfaceColor }, searchOverlayStyle]}
        >
          <View
            className="flex-1"
            style={
              !isSearching && closingSearchWidth !== undefined
                ? { width: closingSearchWidth }
                : undefined
            }
          >
            {search}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}
