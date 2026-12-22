import { ScrollPage, type ScrollPageProps } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { RouteHeader, type RouteHeaderProps } from '@/frontend/appShell/header';
import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';

type SettingsScrollPageProps = Omit<ScrollPageProps, 'topClearance'> & {
  headerProps: RouteHeaderProps;
  /** Native header search on iOS and the fixed Android search row stay outside the scroll view. */
  search?: ReactNode;
};

export function SettingsScrollPage({ headerProps, search, ...props }: SettingsScrollPageProps) {
  const speechInset = useSpeechPlaybackInset();
  return (
    <>
      <RouteHeader {...headerProps} />
      {search}
      <ScrollPage {...props} topClearance={speechInset} />
    </>
  );
}
