import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type TabsItemState = {
  isDisabled: boolean;
  isSelected: boolean;
};

export type TabsItem<TValue extends string> = {
  children?: ReactNode | ((state: TabsItemState) => ReactNode);
  disabled?: boolean;
  label: string;
  testID?: string;
  value: TValue;
};

/**
 * `fill` spans the parent and splits it into equal segments — the default, and
 * what a control sized by its container wants. `hug` sizes the control to its
 * labels and aligns it to the start, for a filter row that should not stretch
 * across the page.
 */
export type TabsLayout = 'fill' | 'hug';

export type TabsVariant = 'segmented' | 'underline' | 'pill';

export type TabsProps<TValue extends string> = {
  accessibilityLabel?: string;
  items: readonly TabsItem<TValue>[];
  layout?: TabsLayout;
  /** The choice belongs to someone else: every option stays visible, none can be picked. */
  locked?: boolean;
  onValueChange: (value: TValue) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  value: TValue;
  /**
   * `segmented` (default) renders a neutral capsule track with an animated sliding pill.
   * `underline` renders a flat horizontal rule with a bottom active indicator.
   * `pill` renders standalone borderless pills without an outer track.
   */
  variant?: TabsVariant;
};
