import { useEffect } from 'react';

import { AccountAvatarMenu } from '@/frontend/appShell/cloud';
import { useCloud } from '@/frontend/hooks/useCloud';

import { useSidebarActions } from '../context';
import { useSidebarPresence } from '../hooks/useSidebarPresence';

type SidebarProfileButtonProps = {
  disabled: boolean;
};

/** Sidebar-scoped wrapper around the shared pure-avatar Liquid Glass account menu. */
export function SidebarProfileButton({ disabled }: SidebarProfileButtonProps) {
  const { cloud } = useCloud({ enabled: false });
  const presence = useSidebarPresence();
  const { openSettingsSubpage, prepareAccountNavigation } =
    useSidebarActions('SidebarProfileButton');

  useEffect(() => {
    if (presence === 'persistent') void cloud.refresh('if-stale').catch(() => {});
  }, [cloud, presence]);

  return (
    <AccountAvatarMenu
      active={presence !== 'closed'}
      disabled={disabled}
      onBeforeNavigate={prepareAccountNavigation}
      onOpenSettingsSubpage={openSettingsSubpage}
      preferredAlign="start"
      source="sidebar"
      testID="sidebar-account-menu"
    />
  );
}
