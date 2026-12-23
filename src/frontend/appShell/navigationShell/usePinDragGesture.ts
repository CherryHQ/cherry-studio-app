import { useDockDragGesture } from '@cherrystudio/ui/components';
import { use } from 'react';

import type { NavigationDockPinId } from '@/shared/data/preference/preferenceSchema';

import { NavigationShellDragContext, useNavigationShellActions } from './state';

export function usePinDragGesture(
  id: NavigationDockPinId,
  source: 'dock' | 'more',
  options?: { onArmedChange?: (armed: boolean) => void },
) {
  const { endDrag, openPinPopover } = useNavigationShellActions();
  const controller = use(NavigationShellDragContext);
  if (!controller) throw new Error('usePinDragGesture requires NavigationShellProvider');
  return useDockDragGesture({
    id,
    source,
    controller,
    endDrag,
    openPinPopover,
    onArmedChange: options?.onArmedChange,
  });
}
