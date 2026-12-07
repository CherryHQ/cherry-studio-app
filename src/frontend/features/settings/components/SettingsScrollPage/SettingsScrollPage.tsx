import { cn } from '@cherrystudio/ui/utils';
import { type PropsWithChildren, type ReactNode, useMemo } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RouteHeader, type RouteHeaderProps } from '@/frontend/appShell/header';
import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';

const SETTINGS_PAGE_VERTICAL_PADDING = 20;

type SettingsScrollPageProps = PropsWithChildren<
  Pick<
    ScrollViewProps,
    'contentInsetAdjustmentBehavior' | 'keyboardDismissMode' | 'keyboardShouldPersistTaps'
  > & {
    contentClassName?: string;
    headerProps: RouteHeaderProps;
    /**
     * An `InlineSearch` for pages that filter their own content.
     *
     * It sits outside the scroll view on purpose: iOS mounts it into the native
     * header, and Android draws a row that has to stay put while the content
     * below it scrolls.
     */
    search?: ReactNode;
  }
>;

export function SettingsScrollPage({
  children,
  contentClassName,
  contentInsetAdjustmentBehavior = 'automatic',
  headerProps,
  keyboardDismissMode,
  keyboardShouldPersistTaps,
  search,
}: SettingsScrollPageProps) {
  const insets = useSafeAreaInsets();
  const speechInset = useSpeechPlaybackInset();
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: insets.bottom + SETTINGS_PAGE_VERTICAL_PADDING,
      paddingTop: SETTINGS_PAGE_VERTICAL_PADDING + speechInset,
    }),
    [insets.bottom, speechInset],
  );

  return (
    <>
      <RouteHeader {...headerProps} />
      {search}
      <ScrollView
        alwaysBounceVertical={false}
        className="flex-1"
        contentContainerClassName={cn('px-4 py-5', contentClassName)}
        contentContainerStyle={contentContainerStyle}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        keyboardDismissMode={keyboardDismissMode}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </>
  );
}
