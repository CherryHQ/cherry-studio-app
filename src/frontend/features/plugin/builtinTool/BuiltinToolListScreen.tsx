import { ScrollPage } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { BuiltinToolGroup } from '../components/BuiltinToolGroup';

export function BuiltinToolListScreen() {
  const { t } = useTranslation();
  const dockClearance = useRootNavigationDockClearance();
  return (
    <>
      <RouteHeader title={t('plugins.builtinTools.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="builtin-tools-list">
        <BuiltinToolGroup />
      </ScrollPage>
    </>
  );
}
