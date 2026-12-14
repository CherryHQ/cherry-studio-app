import type { ViewProps } from 'react-native';

import type { ContentWidth } from '../content-width';

export type PageGutter = 'none' | 'compact' | 'default' | 'wide';

export type PageContainerProps = Pick<ViewProps, 'children' | 'style' | 'testID'> & {
  className?: string;
  gutter?: PageGutter;
  maxWidth?: ContentWidth | 'full';
  flex?: boolean;
  surface?: 'background' | 'card';
};
