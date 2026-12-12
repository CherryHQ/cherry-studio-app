import { layoutSpacing } from '@cherrystudio/ui/layout';
import { useHeaderHeight } from 'expo-router/react-navigation';
import type { ReactNode } from 'react';
import { ScrollView, type ScrollViewProps, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type FormPageProps = {
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  background?: 'page' | 'scroll';
  /** Extra space for an overlapping dock when there is no fixed action bar. */
  bottomClearance?: number;
  contentContainerClassName?: string;
  scrollProps?: Pick<ScrollViewProps, 'contentInsetAdjustmentBehavior' | 'testID'>;
};

export function FormPage({
  children,
  header,
  footer,
  background = 'scroll',
  bottomClearance = 0,
  contentContainerClassName,
  scrollProps,
}: FormPageProps) {
  const headerHeight = useHeaderHeight();
  const { bottom } = useSafeAreaInsets();

  const content = (
    <>
      <ScrollView
        {...scrollProps}
        className={background === 'page' ? 'flex-1' : 'flex-1 bg-background'}
        contentContainerClassName={contentContainerClassName}
        contentContainerStyle={
          footer
            ? undefined
            : { paddingBottom: bottom + bottomClearance + layoutSpacing.listBottomPadding }
        }
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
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
        {background === 'page' ? <View className="flex-1 bg-background">{content}</View> : content}
      </KeyboardAvoidingView>
    </>
  );
}
