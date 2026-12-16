import { useHeaderHeight } from 'expo-router/react-navigation';
import type { ReactNode } from 'react';
import { Platform, ScrollView, type ScrollViewProps, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

/** Plugin pages keep their primary action below the scrolling content and above the keyboard. */
export function PluginPage({
  children,
  contentInsetAdjustmentBehavior = 'never',
  footer,
  testID,
}: {
  children: ReactNode;
  contentInsetAdjustmentBehavior?: ScrollViewProps['contentInsetAdjustmentBehavior'];
  footer?: ReactNode;
  testID?: string;
}) {
  const headerHeight = useHeaderHeight();
  const { bottom } = useSafeAreaInsets();
  const dockClearance = useRootNavigationDockClearance();
  const bottomInset =
    Platform.OS === 'ios' && contentInsetAdjustmentBehavior === 'automatic' ? 0 : bottom;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      style={{ flex: 1 }}
    >
      <View className="flex-1 bg-background">
        <ScrollView
          alwaysBounceVertical={false}
          className="flex-1"
          contentContainerClassName="mx-auto w-full max-w-[720px] gap-8 px-6 py-6"
          contentContainerStyle={
            footer ? undefined : { paddingBottom: bottomInset + dockClearance + 24 }
          }
          contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          testID={testID}
        >
          {children}
        </ScrollView>
        {footer ? (
          <View
            className="gap-3 border-t border-border-subtle bg-background px-6 pt-4"
            style={{ paddingBottom: Math.max(bottom, 16) }}
          >
            {footer}
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}
