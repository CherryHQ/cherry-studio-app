import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CONTENT_WIDTH_CLASSES } from '../content-width';
import { layoutSpacing } from '../spacing';

export type KeyboardFormProps = {
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  /** Measured by the navigation host, outside the keyboard avoidance region. */
  headerHeight: number;
  /** A reading column supplies its own width. A framed page already has a constrained parent. */
  layout?: 'column' | 'framed';
  bottomClearance?: number;
  testID?: string;
};

export function KeyboardForm({
  children,
  header,
  footer,
  layout = 'framed',
  headerHeight,
  bottomClearance = 0,
  testID,
}: KeyboardFormProps) {
  const { bottom } = useSafeAreaInsets();
  const column = layout === 'column';
  const content = (
    <>
      <ScrollView
        className={column ? 'flex-1' : 'flex-1 bg-background'}
        contentContainerClassName={
          column
            ? `mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-8 px-6 py-6`
            : 'flex-grow gap-6 px-6 py-6'
        }
        contentContainerStyle={
          footer
            ? undefined
            : { paddingBottom: bottom + bottomClearance + layoutSpacing.listBottomPadding }
        }
        contentInsetAdjustmentBehavior={column ? undefined : 'never'}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        testID={testID}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          className="gap-3 border-t border-border-subtle bg-background px-6 pt-4"
          style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
        >
          {footer}
        </View>
      ) : null}
    </>
  );

  return (
    <>
      {header}
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
        style={{ flex: 1 }}
      >
        {column ? <View className="flex-1 bg-background">{content}</View> : content}
      </KeyboardAvoidingView>
    </>
  );
}
