import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';

import { BuiltinToolGroup } from '../components/BuiltinToolGroup';
import { PluginPage } from '../components/PluginPage';

export function BuiltinToolListScreen() {
  const { t } = useTranslation();
  return (
    <>
      <RouteHeader title={t('plugins.builtinTools.title')} />
      <PluginPage testID="builtin-tools-list">
        <BuiltinToolGroup />
      </PluginPage>
    </>
  );
}
