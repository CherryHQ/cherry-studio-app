import { ScrollPage } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { BuiltinToolGroup } from './components/BuiltinToolGroup';
import { McpServerGroup } from './components/McpServerGroup';
import { PluginCatalogGroup } from './components/PluginCatalogGroup';
import { SshConnectionGroup } from './components/SshConnectionGroup';

export function PluginListScreen() {
  const { t } = useTranslation();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('plugins.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="plugins-list">
        <PluginCatalogGroup />
        <McpServerGroup />
        <SshConnectionGroup />
        <BuiltinToolGroup />
      </ScrollPage>
    </>
  );
}
