import { ScrollPage } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { SshConnectionGroup } from '../components/SshConnectionGroup';

export function SshConnectionListScreen() {
  const { t } = useTranslation();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('ssh.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="ssh-list">
        <SshConnectionGroup />
      </ScrollPage>
    </>
  );
}
