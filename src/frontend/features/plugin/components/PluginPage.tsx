import { CONTENT_WIDTH_CLASSES } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { FormPage } from '@/frontend/appShell/layout';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

/** Plugin pages keep their primary action below the scrolling content and above the keyboard. */
export function PluginPage({
  children,
  footer,
  testID,
}: {
  children: ReactNode;
  footer?: ReactNode;
  testID?: string;
}) {
  const dockClearance = useRootNavigationDockClearance();

  return (
    <FormPage
      background="page"
      bottomClearance={dockClearance}
      contentContainerClassName={`mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-8 px-6 py-6`}
      footer={footer}
      scrollProps={{ testID }}
    >
      {children}
    </FormPage>
  );
}
