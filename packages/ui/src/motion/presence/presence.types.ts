import type { ViewProps } from 'react-native';

export type PresenceVariant = 'fade' | 'fade-scale';

export type PresenceProps = Pick<ViewProps, 'children' | 'style' | 'testID'> & {
  className?: string;
  variant?: PresenceVariant;
  visible?: boolean;
};
