import type { LucideIconComponent } from '@cherrystudio/app-icons';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { ActionMenu, type MenuItem } from '@ui/components/menu';
import { Surface } from '@ui/components/surface';
import { HeaderIconButton } from '@ui/components/toolbar';
import { Glyph } from '@ui/components/typography/glyph';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { duration, easing } from '@ui/motion/tokens';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const DEFAULT_SIDE_OFFSET = 16;
const COMPACT_IDLE_DELAY_MS = 3500;
const COMPACT_IDLE_OPACITY = 0.42;

export type FloatingWebChromeAction = {
  accessibilityLabel: string;
  icon: LucideIconComponent;
  onPress: () => void;
  testID?: string;
};

/** Edge-to-edge top floating glass capsule bar for embedded web/MiniApp surfaces. */
export function FloatingWebChrome({
  topOffset,
  leftOffset = DEFAULT_SIDE_OFFSET,
  rightOffset = DEFAULT_SIDE_OFFSET,
  compact = false,
  leadingAction,
  primaryAction,
  menuItems,
  menuLabel,
  menuTestID,
  fallbackAction,
  testID,
}: {
  topOffset: number;
  leftOffset?: number;
  rightOffset?: number;
  compact?: boolean;
  leadingAction?: FloatingWebChromeAction;
  primaryAction?: FloatingWebChromeAction;
  menuItems?: readonly MenuItem[];
  menuLabel?: string;
  menuTestID?: string;
  fallbackAction?: FloatingWebChromeAction;
  testID?: string;
}) {
  const reducedMotion = useLiveReducedMotion({ pendingValue: false });
  const [wakeTick, setWakeTick] = useState(0);
  const opacity = useSharedValue(1);

  const wakeCompactChrome = useCallback(() => {
    setWakeTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    const animateTo = (target: number) => {
      opacity.value = reducedMotion
        ? target
        : withTiming(target, { duration: duration.fast, easing: easing.inOut });
    };

    if (!compact) {
      animateTo(1);
      return;
    }

    // Only animate back to full opacity after a user wake (or compact mount); avoids
    // triggering a redundant timing call when already bright.
    if (wakeTick > 0 || opacity.value !== 1) {
      animateTo(1);
    }

    const timer = setTimeout(() => {
      animateTo(COMPACT_IDLE_OPACITY);
    }, COMPACT_IDLE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [compact, opacity, reducedMotion, wakeTick]);

  const animatedCompactStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const compactMenuItems = useMemo<MenuItem[]>(() => {
    const base = menuItems ? [...menuItems] : [];
    const items: MenuItem[] = primaryAction
      ? [
          {
            id: 'floating-chrome-primary',
            label: primaryAction.accessibilityLabel,
            onPress: () => {
              wakeCompactChrome();
              primaryAction.onPress();
            },
          },
          ...base.map((item) => ({
            ...item,
            onPress: () => {
              wakeCompactChrome();
              item.onPress();
            },
          })),
        ]
      : base.map((item) => ({
          ...item,
          onPress: () => {
            wakeCompactChrome();
            item.onPress();
          },
        }));
    return items;
  }, [menuItems, primaryAction, wakeCompactChrome]);

  if (compact) {
    const hasLeftSlot = compactMenuItems.length > 0 || Boolean(fallbackAction);
    const hasRightSlot = Boolean(leadingAction);
    if (!hasLeftSlot && !hasRightSlot) return null;

    return (
      <View
        className="absolute z-20 flex-row items-center justify-end"
        pointerEvents="box-none"
        style={{ top: topOffset, left: leftOffset, right: rightOffset }}
        testID={testID}
      >
        <Animated.View onTouchStart={wakeCompactChrome} style={animatedCompactStyle}>
          <Surface className="border border-border/60" interactive shape="pill" tone="default">
            <View className="flex-row items-center">
              {compactMenuItems.length > 0 ? (
                <ActionMenu items={compactMenuItems}>
                  <View
                    accessibilityLabel={menuLabel}
                    accessibilityRole="button"
                    className="h-9 w-9 items-center justify-center"
                    testID={menuTestID}
                  >
                    <Glyph icon={EllipsisIcon} size="navigation" />
                  </View>
                </ActionMenu>
              ) : fallbackAction ? (
                <HeaderIconButton
                  accessibilityLabel={fallbackAction.accessibilityLabel}
                  onPress={() => {
                    wakeCompactChrome();
                    fallbackAction.onPress();
                  }}
                  testID={fallbackAction.testID}
                >
                  <Glyph icon={fallbackAction.icon} size="navigation" />
                </HeaderIconButton>
              ) : null}

              {hasLeftSlot && hasRightSlot ? <View className="h-4 w-px bg-border/60" /> : null}

              {leadingAction ? (
                <HeaderIconButton
                  accessibilityLabel={leadingAction.accessibilityLabel}
                  onPress={() => {
                    wakeCompactChrome();
                    leadingAction.onPress();
                  }}
                  testID={leadingAction.testID}
                >
                  <Glyph icon={XIcon} size="navigation" />
                </HeaderIconButton>
              ) : null}
            </View>
          </Surface>
        </Animated.View>
      </View>
    );
  }

  const hasTrailingPill = Boolean(primaryAction) && Boolean(menuItems && menuItems.length > 0);
  return (
    <View
      className="absolute z-20 flex-row items-center justify-between"
      pointerEvents="box-none"
      style={{ top: topOffset, left: leftOffset, right: rightOffset }}
      testID={testID}
    >
      {leadingAction ? (
        <Surface className="border border-border/60" interactive shape="circle" tone="default">
          <HeaderIconButton
            accessibilityLabel={leadingAction.accessibilityLabel}
            onPress={leadingAction.onPress}
            testID={leadingAction.testID}
          >
            <Glyph icon={leadingAction.icon} size="navigation" />
          </HeaderIconButton>
        </Surface>
      ) : (
        <View />
      )}

      {hasTrailingPill && primaryAction && menuItems ? (
        <Surface className="border border-border/60" interactive shape="pill" tone="default">
          <View className="flex-row items-center">
            <HeaderIconButton
              accessibilityLabel={primaryAction.accessibilityLabel}
              onPress={primaryAction.onPress}
              testID={primaryAction.testID}
            >
              <Glyph icon={primaryAction.icon} size="navigation" />
            </HeaderIconButton>
            <ActionMenu items={menuItems}>
              <View
                accessibilityLabel={menuLabel}
                accessibilityRole="button"
                className="size-10 items-center justify-center"
                testID={menuTestID}
              >
                <Glyph icon={EllipsisIcon} size="navigation" />
              </View>
            </ActionMenu>
          </View>
        </Surface>
      ) : fallbackAction ? (
        <Surface className="border border-border/60" interactive shape="circle" tone="default">
          <HeaderIconButton
            accessibilityLabel={fallbackAction.accessibilityLabel}
            onPress={fallbackAction.onPress}
            testID={fallbackAction.testID}
          >
            <Glyph icon={fallbackAction.icon} size="navigation" />
          </HeaderIconButton>
        </Surface>
      ) : null}
    </View>
  );
}

/** Positioned overlay slot beneath `FloatingWebChrome` for transient notices. */
export function FloatingWebBanner({
  topOffset,
  leftOffset = DEFAULT_SIDE_OFFSET,
  rightOffset = DEFAULT_SIDE_OFFSET,
  children,
}: {
  topOffset: number;
  leftOffset?: number;
  rightOffset?: number;
  children: ReactNode;
}) {
  return (
    <View
      className="absolute z-10"
      pointerEvents="box-none"
      style={{ top: topOffset, left: leftOffset, right: rightOffset }}
    >
      {children}
    </View>
  );
}
