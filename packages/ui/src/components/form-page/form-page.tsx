import { type PropsWithChildren, type ReactNode, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { Spinner } from '../loading/spinner';
import { ScrollInteractionBoundary } from '../scroll-interaction';
import { Sortable, useSortableScrollController } from '../sortable';
import {
  Consent,
  ErrorMessage,
  FieldLabel,
  Preview,
  Reference,
  Result,
  Submitting,
  TextArea,
} from './fields';

const automatic = {
  bottomOffset: layoutSpacing.keyboardClearance,
  contentInsetAdjustmentBehavior: 'automatic',
  disableScrollOnKeyboardHide: true,
  keyboardDismissMode: 'on-drag',
  keyboardShouldPersistTaps: 'handled',
  mode: 'layout',
  showsVerticalScrollIndicator: false,
} as const;

function Fields({ children, footer }: PropsWithChildren<{ footer?: ReactNode }>) {
  if (footer) {
    return (
      <ContentStack size="fill">
        <KeyboardAwareScrollView {...automatic} contentContainerClassName="gap-6 px-4 pt-5 pb-8">
          {children}
        </KeyboardAwareScrollView>
        {footer}
      </ContentStack>
    );
  }
  return (
    <KeyboardAwareScrollView {...automatic} alwaysBounceVertical={false} style={styles.screen}>
      <View className="gap-6 px-4 py-5">{children}</View>
    </KeyboardAwareScrollView>
  );
}

/** Keep the native scroll owner mounted while fields load. A fixed action owns its own bottom inset. */
function SortableFields({
  children,
  header,
  footer,
  loading,
  loadingLabel,
  testID,
}: PropsWithChildren<{
  header?: ReactNode;
  footer?: ReactNode;
  loading: boolean;
  loadingLabel: string;
  testID?: string;
}>) {
  const { bottom } = useSafeAreaInsets();
  const scroll = useSortableScrollController<KeyboardAwareScrollViewRef>();
  const hasFooter = Boolean(footer);
  const contentContainerStyle = useMemo(
    () => (hasFooter ? styles.content : [styles.content, { paddingBottom: bottom }]),
    [hasFooter, bottom],
  );
  return (
    <ContentStack size="fill" testID={testID}>
      <Sortable.Root scrollController={scroll.controller}>
        {({ isDragging }) => (
          <ScrollInteractionBoundary>
            {(scrollHandlers) => (
              <KeyboardAwareScrollView
                {...automatic}
                {...scrollHandlers}
                alwaysBounceVertical={false}
                contentContainerStyle={contentContainerStyle}
                onScroll={scroll.onScroll}
                ref={scroll.setRef}
                scrollEnabled={!isDragging}
                style={styles.screen}
              >
                {header}
                {loading ? (
                  <View className="items-center py-10">
                    <Spinner accessibilityLabel={loadingLabel} />
                  </View>
                ) : (
                  <View className="gap-6 px-4 pt-3 pb-8">{children}</View>
                )}
              </KeyboardAwareScrollView>
            )}
          </ScrollInteractionBoundary>
        )}
      </Sortable.Root>
      {footer}
    </ContentStack>
  );
}

function Segments({ children }: PropsWithChildren) {
  const { bottom } = useSafeAreaInsets();
  return (
    <KeyboardAwareScrollView
      alwaysBounceVertical={false}
      bottomOffset={layoutSpacing.keyboardClearance}
      contentContainerClassName="gap-2 px-4 pt-4"
      contentContainerStyle={{ paddingBottom: layoutSpacing.listBottomPadding + bottom }}
      contentInsetAdjustmentBehavior="never"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      className="flex-1"
    >
      {children}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  screen: {
    flex: 1,
  },
});

export const FormPage = Object.assign(Fields, {
  Sortable: SortableFields,
  Segments,
  FieldLabel,
  Error: ErrorMessage,
  TextArea,
  Preview,
  Consent,
  Submitting,
  Result,
  Reference,
});
