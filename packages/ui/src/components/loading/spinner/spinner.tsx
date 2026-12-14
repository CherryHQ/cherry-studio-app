import type { Ref } from 'react';
import type { ViewInstance, ViewProps } from 'react-native';

import { useThemeColor } from '../../../utils/use-theme-color';
import { SpinnerControl } from './spinner-control/spinner-control';

export type SpinnerSize = 'default' | 'lg' | 'sm';
export type SpinnerColor =
  | 'danger'
  | 'default'
  | 'foreground'
  | 'success'
  | 'warning'
  | (string & {});

export type SpinnerProps = Omit<ViewProps, 'children'> & {
  className?: string;
  color?: SpinnerColor;
  size?: SpinnerSize;
  ref?: Ref<ViewInstance>;
};

function ForegroundSpinner(props: SpinnerProps) {
  const foreground = useThemeColor('foreground');
  return <SpinnerControl {...props} color={foreground} />;
}

export function Spinner(props: SpinnerProps) {
  return props.color === 'foreground' ? (
    <ForegroundSpinner {...props} />
  ) : (
    <SpinnerControl {...props} />
  );
}
