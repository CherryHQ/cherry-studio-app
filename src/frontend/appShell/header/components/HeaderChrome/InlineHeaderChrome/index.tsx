import { Toolbar } from '@cherrystudio/ui/components';

import { usePaneChrome } from '@/frontend/appShell/layout';

import type { HeaderChromeProps } from '../HeaderChrome.types';

/** A pane may add one action before the actions supplied by the route. */
export function InlineHeaderChrome({ rightActions, ...props }: HeaderChromeProps) {
  const paneAction = usePaneChrome()?.headerAction;
  return (
    <Toolbar.Inline
      {...props}
      rightActions={paneAction ? [paneAction, ...(rightActions ?? [])] : rightActions}
    />
  );
}
