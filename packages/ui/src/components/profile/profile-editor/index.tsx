import { type ReactNode, useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { layoutSpacing } from '../../../layout/spacing';

type EditorProps = {
  children: ReactNode;
  footer?: ReactNode;
  headerHeight: number;
  inSheet: boolean;
};

export function Editor({ children, footer, headerHeight, inSheet }: EditorProps) {
  const { bottom } = useSafeAreaInsets();
  // An opaque header already consumed the top inset. Only one of the sheet,
  // scroll content or footer should keep the home indicator clear after image picking.
  const clearance = inSheet || footer ? 0 : bottom;
  const content = useMemo(
    () => ({ paddingBottom: layoutSpacing.itemGap + clearance }),
    [clearance],
  );
  return (
    <KeyboardAvoidingView
      behavior="padding"
      enabled={!inSheet}
      keyboardVerticalOffset={headerHeight}
      className="flex-1"
    >
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerClassName="gap-6 px-4 pt-3"
        contentContainerStyle={content}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          className="border-t border-border-subtle bg-background px-4 pt-4"
          style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
        >
          {footer}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
