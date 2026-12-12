import type { ViewProps } from 'react-native';

export type PageGutter = 'none' | 'compact' | 'default' | 'wide';

export type PageContainerProps = Pick<ViewProps, 'children' | 'style' | 'testID'> & {
  className?: string;
  gutter?: PageGutter;
  flex?: boolean;
};
