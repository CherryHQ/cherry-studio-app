import type { SharedValue } from 'react-native-reanimated';

export type DrawerPositionProps = {
  bottomAccessoryHeight: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dockLift?: SharedValue<number>;
  hasTurnDirectory: boolean;
  keyboardOffset: number;
};
