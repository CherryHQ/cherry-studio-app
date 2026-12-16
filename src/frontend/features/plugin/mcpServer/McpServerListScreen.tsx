import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';

import { McpServerGroup } from '../components/McpServerGroup';
import { PluginPage } from '../components/PluginPage';

export function McpServerListScreen() {
  const { t } = useTranslation();
  return (
    <>
      <RouteHeader title={t('plugins.mcp.title')} />
      <PluginPage testID="mcp-list">
        <McpServerGroup />
      </PluginPage>
    </>
  );
}
