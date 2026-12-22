import { Stack, useIsPreview } from 'expo-router';

import { renderHeaderToolbarItem } from '../HeaderAction';
import type { HeaderActionGroupProps } from './HeaderActionGroup';

/** Delegates the action surface and adjacent-item grouping to the iOS native toolbar. */
export function HeaderActionGroup({ actions, placement, tone }: HeaderActionGroupProps) {
  const isPreview = useIsPreview();

  if (isPreview || actions.length === 0) {
    return null;
  }

  return (
    <Stack.Toolbar placement={placement}>
      {actions.map((action) => renderHeaderToolbarItem(action, tone))}
    </Stack.Toolbar>
  );
}
