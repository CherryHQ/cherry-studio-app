import type { ViewProps } from 'react-native';

export type BackgroundPressAreaProps = ViewProps & {
  disabled?: boolean;
  fill?: boolean;
  mode?: 'background' | 'dismiss';
  onPress: () => void;
};

export type BackgroundPressAdapterProps = ViewProps & {
  enabled: boolean;
  mode: 'background' | 'dismiss' | 'exclusion';
  onBackgroundPress: () => void;
};
