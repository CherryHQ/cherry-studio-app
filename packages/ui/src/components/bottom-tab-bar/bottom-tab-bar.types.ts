import type { ReactNode, RefObject } from 'react';
import type { LayoutChangeEvent, StyleProp, ViewInstance, ViewStyle } from 'react-native';

/** Total touch-row height for the borderless bottom tab bar. */
export const BOTTOM_TAB_BAR_ROW_HEIGHT = 48;

/** Resting selection pill width matching the compact iOS dock capsule. */
export const BOTTOM_TAB_BAR_PILL_WIDTH = 76;

/** Resting selection pill height matching the compact iOS dock capsule. */
export const BOTTOM_TAB_BAR_PILL_HEIGHT = 44;

export type BottomTabBarItem<TValue extends string = string> = {
  accessibilityLabel: string;
  /** Keeps the slot mounted off-layout while an active drag gesture is in flight. */
  detached?: boolean;
  disabled?: boolean;
  /** Renders a dashed drop-target preview slot rather than a standard tab button. */
  isPreview?: boolean;
  renderIcon: (state: { isActive: boolean }) => ReactNode;
  testID?: string;
  value: TValue;
};

export type BottomTabBarProps<TValue extends string = string> = {
  accessibilityLabel?: string;
  containerRef?: RefObject<ViewInstance | null>;
  interactive?: boolean;
  items: readonly BottomTabBarItem<TValue>[];
  /** True while the host router still has an uncommitted navigation transition in flight. */
  navigationPending?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
  onValueChange: (value: TValue) => void;
  renderItemWrapper?: (item: BottomTabBarItem<TValue>, children: ReactNode) => ReactNode;
  style?: StyleProp<ViewStyle>;
  suppressIndicator?: boolean;
  testID?: string;
  value: TValue | undefined;
};
