import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';

import { PluginPage } from '../components/PluginPage';
import { SshConnectionGroup } from '../components/SshConnectionGroup';

export function SshConnectionListScreen() {
  const { t } = useTranslation();
  return (
    <>
      <RouteHeader title={t('ssh.title')} />
      <PluginPage testID="ssh-list">
        <SshConnectionGroup />
      </PluginPage>
    </>
  );
}
