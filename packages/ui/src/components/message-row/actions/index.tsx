import { BackgroundPressExclusion } from '@ui/components/background-press';
import type { PropsWithChildren } from 'react';
import { View } from 'react-native';

function UserActions({ children }: PropsWithChildren) {
  return (
    <BackgroundPressExclusion>
      <View className="min-h-7 w-full flex-row items-center justify-end gap-2">{children}</View>
    </BackgroundPressExclusion>
  );
}
function Actions({ children, testID }: PropsWithChildren<{ testID?: string }>) {
  return (
    <View className="min-h-7 shrink-0 flex-row items-center gap-1" testID={testID}>
      {children}
    </View>
  );
}
export const MessageActions = Object.assign(Actions, { User: UserActions });
