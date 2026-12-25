import { ScrollPage } from '@cherrystudio/ui/layout';

import { RouteHeader } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useI18n } from '@/frontend/i18n';

import { BuiltinToolGroup } from './components/BuiltinToolGroup';

export function BuiltinToolListScreen() {
  const { t } = useI18n();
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

export { BUILTIN_TOOL_IDS, BUILTIN_TOOLS, type BuiltinToolId } from './catalog';
export { FetchUrlsToolScreen, WebSearchToolScreen } from './web';
export { DocumentParserToolScreen, OcrToolScreen } from './files';
export { getWebSearchProviderDisplayName } from './utils/providerSettings';
