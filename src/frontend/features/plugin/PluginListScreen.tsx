import { ScrollPage } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { PluginCatalogGroup } from './components/PluginCatalogGroup';

export function PluginListScreen() {
  const { t } = useTranslation();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('plugins.catalog.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="plugins-list">
        <PluginCatalogGroup />
      </ScrollPage>
    </>
  );
}
