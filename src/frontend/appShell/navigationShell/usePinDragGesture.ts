import { useDockDragGesture } from '@cherrystudio/ui/components';
import { use } from 'react';

import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import { NavigationShellDragContext, useNavigationShellActions } from './state';

export function usePinDragGesture(
  id: NavigationPinTabId,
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
