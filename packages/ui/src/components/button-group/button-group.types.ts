import type { ReactElement, ReactNode, Ref } from 'react';
import type { PressableProps, ViewInstance } from 'react-native';

import type { PressHapticIntent } from '../../haptics';

export type ButtonGroupShape = 'pill' | 'rounded';
export type ButtonGroupSize = 'sm' | 'default' | 'lg';

export type ButtonGroupProps = {
  accessibilityLabel?: string;
  children?: ReactNode;
  shape?: ButtonGroupShape;
  size?: ButtonGroupSize;
  testID?: string;
};

export type ButtonGroupItemProps = Omit<
  PressableProps,
  'children' | 'className' | 'hitSlop' | 'style'
> & {
  children?: ReactNode;
  destructive?: boolean;
  haptic?: PressHapticIntent | false;
  icon?: ReactElement<{ className?: string }>;
  loading?: boolean;
  ref?: Ref<ViewInstance>;
  testID?: string;
};

export type ButtonGroupSeparatorProps = {
  testID?: string;
};
