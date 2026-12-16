import type { ReactElement, ReactNode, Ref } from 'react';
import type { PressableProps, StyleProp, ViewInstance, ViewStyle } from 'react-native';

import type { PressHapticIntent } from '../../haptics';

export type ButtonGroupShape = 'pill' | 'rounded';
export type ButtonGroupSize = 'sm' | 'default' | 'lg';

export type ButtonGroupProps = {
  accessibilityLabel?: string;
  children?: ReactNode;
  className?: string;
  shape?: ButtonGroupShape;
  size?: ButtonGroupSize;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export type ButtonGroupItemProps = Omit<PressableProps, 'children' | 'className' | 'style'> & {
  children?: ReactNode;
  className?: string;
  destructive?: boolean;
  haptic?: PressHapticIntent | false;
  icon?: ReactElement<{ className?: string }>;
  loading?: boolean;
  ref?: Ref<ViewInstance>;
  testID?: string;
};

export type ButtonGroupSeparatorProps = {
  className?: string;
  testID?: string;
};
