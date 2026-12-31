import { Button, ContentState } from '@cherrystudio/ui/components';
import { useLocalSearchParams } from 'expo-router';

import { RouteHeader } from '@/frontend/appShell/header';
import { PluginConnect, type PluginConnectLayoutProps } from '@/frontend/components/PluginConnect';
import { usePluginCatalog } from '@/frontend/hooks/plugin';
import { useI18n } from '@/frontend/i18n';
import { PluginIdSchema } from '@/shared/data/types/plugin';

import { PluginIdentity } from '../../components/PluginIdentity';
import { PluginPage } from '../../components/PluginPage';

function ConnectionPage({
  entry,
  children,
  action,
  alternatives,
  testID,
}: PluginConnectLayoutProps) {
  const { t } = useI18n();
  const name = t(`plugins.catalog.${entry.id}.name`);
  return (
    <>
      <RouteHeader title={t('plugins.connectTitle', { name })} />
      <PluginPage
        testID={testID}
        footer={
          <>
            {alternatives}
            {action ? (
              <Button
                size="lg"
                loading={action.loading}
                disabled={action.disabled}
                onPress={action.onPress}
                testID={action.testID}
              >
                {action.label}
              </Button>
            ) : null}
          </>
        }
      >
        <PluginIdentity entry={entry} />
        {children}
      </PluginPage>
    </>
  );
}

export function PluginConnectScreen() {
  const { pluginId } = useLocalSearchParams<{ pluginId: string }>();
  const parsed = PluginIdSchema.safeParse(pluginId);
  const { t } = useI18n();
  const catalog = usePluginCatalog();
  if (!parsed.success) return <ContentState.Empty title={t('plugins.notFound')} />;
  if (catalog.isLoading) return <ContentState.Loading title={t('plugins.loading')} />;
  if (catalog.isError && !catalog.data)
    return (
      <ContentState.Error
        title={t('plugins.loadFailed')}
        primaryAction={{ children: t('common.retry'), onPress: () => void catalog.refetch() }}
      />
    );
  const entry = catalog.data?.find((item) => item.id === parsed.data);
  if (!entry) return <ContentState.Empty title={t('plugins.unavailable')} />;
  return (
    <PluginConnect
      renderLayout={(props) => <ConnectionPage {...props} />}
      key={entry.id}
      entry={entry}
    />
  );
}

export { PluginCallbackScreen } from './callback';
