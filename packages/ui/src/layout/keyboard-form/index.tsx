import { type ReactNode, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  KeyboardAvoidingView,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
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
  const [footerHeight, setFooterHeight] = useState(0);
  const column = layout === 'column';
  // Android scrolls the whole input into its resized viewport. iOS needs explicit caret tracking.
  const tracksCaret = Platform.OS === 'ios';
  const FormScroll = tracksCaret ? KeyboardAwareScrollView : ScrollView;
  const actions = footer ? (
    <View
      className="gap-3 border-t border-border-subtle bg-background px-6 pt-4"
      style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
    >
      {footer}
    </View>
  ) : null;
  const content = (
    <>
      <FormScroll
        bottomOffset={
          tracksCaret ? layoutSpacing.keyboardClearance + (footer ? footerHeight : 0) : undefined
        }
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
        disableScrollOnKeyboardHide={tracksCaret || undefined}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        testID={testID}
      >
        {children}
      </FormScroll>
      {tracksCaret && actions ? (
        <KeyboardStickyView onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}>
          {actions}
        </KeyboardStickyView>
      ) : (
        actions
      )}
    </>
  );
  const body = column ? <View className="flex-1 bg-background">{content}</View> : content;

  return (
    <>
      {header}
      {tracksCaret ? (
        body
      ) : (
        <KeyboardAvoidingView
          behavior="padding"
          keyboardVerticalOffset={headerHeight}
          style={{ flex: 1 }}
        >
          {body}
        </KeyboardAvoidingView>
      )}
    </>
  );
}
