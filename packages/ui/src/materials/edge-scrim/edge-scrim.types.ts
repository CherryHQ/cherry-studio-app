import type { LinearGradientProps } from 'expo-linear-gradient';

export type EdgeScrimDirection =
  | 'top-to-bottom'
  | 'bottom-to-top'
  | 'left-to-right'
  | 'right-to-left';

export type EdgeScrimProps = Pick<
  LinearGradientProps,
  'children' | 'end' | 'locations' | 'pointerEvents' | 'start' | 'style' | 'testID'
> & {
  className?: string;
  colors?: LinearGradientProps['colors'];
  direction?: EdgeScrimDirection;
  color?: string;
  transparentColor?: string;
};
