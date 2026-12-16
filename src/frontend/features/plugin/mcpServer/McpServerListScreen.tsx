import { ScrollPage } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { McpServerGroup } from '../components/McpServerGroup';

export function McpServerListScreen() {
  const { t } = useTranslation();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('plugins.mcp.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="mcp-list">
        <McpServerGroup />
      </ScrollPage>
    </>
  );
}
