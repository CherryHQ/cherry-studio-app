import type { Ref } from 'react';
import type { ViewInstance, ViewProps } from 'react-native';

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
