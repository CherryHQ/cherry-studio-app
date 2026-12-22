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
    <FormPage layout="column" bottomClearance={dockClearance} footer={footer} testID={testID}>
      {children}
    </FormPage>
  );
}
