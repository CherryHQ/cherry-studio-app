import { ScrollPage } from '@cherrystudio/ui/layout';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useI18n } from '@/frontend/i18n';

import { McpServerGroup } from './components/McpServerGroup';
import { PluginCatalogGroup } from './components/PluginCatalogGroup';
import { RuntimePluginGroup } from './components/RuntimePluginGroup';
import { SshConnectionGroup } from './components/SshConnectionGroup';

export function PluginListScreen() {
  const { t } = useI18n();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('plugins.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="plugins-list">
        <PluginCatalogGroup />
        <RuntimePluginGroup />
        <McpServerGroup />
        <SshConnectionGroup />
      </ScrollPage>
    </>
  );
}
