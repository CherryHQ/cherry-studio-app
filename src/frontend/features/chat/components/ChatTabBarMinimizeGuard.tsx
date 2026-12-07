import { useComposerExpansion } from '@cherrystudio/ui/components';
import { memo } from 'react';

import { useLockTabBarMinimize } from '@/frontend/appShell/navigationShell/state';
import { useComposerAttachments, useComposerDraftSelector } from '@/frontend/components/Composer';

import { useIsChatShareSelecting } from '../share/chatShareSelection';

function selectHasDraft(draft: string) {
  return draft.length > 0;
}

/**
 * Locks native iOS 26 tab bar minimization from a zero-UI leaf observer whenever the composer
 * carries rich state (draft text, attachments, fullscreen expansion, or share selection) so the
 * parent chat screen does not re-render as draft state changes.
 */
export const ChatTabBarMinimizeGuard = memo(function ChatTabBarMinimizeGuard({
  locked = false,
}: {
  locked?: boolean;
}) {
  const hasDraft = useComposerDraftSelector(selectHasDraft);
  const hasAttachments = useComposerAttachments().length > 0;
  const isExpanded = useComposerExpansion()?.state.isPresented ?? false;
  const isSelecting = useIsChatShareSelecting();

  useLockTabBarMinimize(locked || hasDraft || hasAttachments || isExpanded || isSelecting);
  return null;
});
