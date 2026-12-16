import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';

import { PluginCatalogGroup } from './components/PluginCatalogGroup';
import { PluginPage } from './components/PluginPage';

export function PluginListScreen() {
  const { t } = useTranslation();
  return (
    <>
      <RouteHeader title={t('plugins.catalog.title')} />
      <PluginPage testID="plugins-list">
        <PluginCatalogGroup />
      </PluginPage>
    </>
  );
}
