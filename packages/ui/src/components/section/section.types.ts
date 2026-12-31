import type { ReactNode } from 'react';
import type { AccessibilityProps, PressableProps, ViewProps } from 'react-native';

export type SectionProps = Omit<ViewProps, 'children' | 'className' | 'hitSlop' | 'style'> & {
  children?: ReactNode;
  contentClassName?: string;
  padded?: boolean;
  separators?: boolean;
  footer?: ReactNode;
  title?: ReactNode;
  variant?: SectionVariant;
};

export type SectionVariant = 'grouped' | 'plain';

export type SectionHeaderProps = Omit<ViewProps, 'children' | 'className' | 'hitSlop' | 'style'> & {
  children?: ReactNode;
  title: ReactNode;
};

type SectionItemBaseProps = AccessibilityProps &
  Pick<ViewProps, 'onAccessibilityAction'> & {
    density?: SectionItemDensity;
    /** Omit row insets when the containing surface already owns the content gutter. */
    inset?: 'default' | 'none';
    destructive?: boolean;
    disabled?: boolean;
    /**
     * Shows the value at full contrast without its edit affordance, which the owner's mark replaces
     * outside a `LockedGroup`, and explains the lock when pressed. Rows that edit lock by default
     * inside a `LockedGroup`.
     */
    locked?: boolean;
    onPress?: () => void;
    onPressIn?: PressableProps['onPressIn'];
    onPressOut?: PressableProps['onPressOut'];
    testID?: string;
  };

export type SectionItemDensity = 'compact' | 'comfortable' | 'default';

type SectionItemSlotsProps = {
  children?: never;
  description?: ReactNode;
  label: ReactNode;
  leading?: ReactNode;
  showChevron?: boolean;
  trailing?: ReactNode;
};

type SectionItemCustomProps = {
  children: ReactNode;
  description?: never;
  label?: never;
  leading?: never;
  showChevron?: never;
  trailing?: never;
};

export type SectionItemProps = SectionItemBaseProps &
  (SectionItemSlotsProps | SectionItemCustomProps);

export type SectionIdentityItemProps = Omit<SectionItemBaseProps, 'destructive'> & {
  label: string;
  labelAccessory?: ReactNode;
  leading?: ReactNode;
  description?: string;
  prominence?: 'default' | 'strong';
  showChevron?: boolean;
  trailing?: ReactNode;
};

export type SectionRadioItemProps = Omit<
  SectionItemBaseProps,
  'accessibilityRole' | 'accessibilityState' | 'onPress'
> & {
  description?: ReactNode;
  label: ReactNode;
  leading?: ReactNode;
  onPress: () => void;
  selected: boolean;
};

export type SectionSwitchItemProps = Omit<
  SectionItemBaseProps,
  'accessibilityRole' | 'accessibilityState' | 'onPress'
> & {
  description?: ReactNode;
  label: ReactNode;
  leading?: ReactNode;
  onValueChange: (value: boolean) => void;
  value: boolean;
};

export type SectionSelectItemProps = Omit<
  SectionItemBaseProps,
  'accessibilityRole' | 'accessibilityState' | 'onPress'
> & {
  description?: ReactNode;
  label: ReactNode;
  leading?: ReactNode;
  onPress: () => void;
  value: ReactNode;
  valueLeading?: ReactNode;
};
