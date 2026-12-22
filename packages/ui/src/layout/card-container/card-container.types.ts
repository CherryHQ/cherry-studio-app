import type { ViewProps } from 'react-native';

export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export type CardContainerProps = Pick<ViewProps, 'children' | 'style' | 'testID'> & {
  bordered?: boolean;
  className?: string;
  padding?: CardPadding;
};
