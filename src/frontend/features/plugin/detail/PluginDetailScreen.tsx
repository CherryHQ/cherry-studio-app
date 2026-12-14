import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import SquareArrowOutUpRightIcon from '@cherrystudio/app-icons/icons/square-arrow-out-up-right';
import { Button, ContentState, Typography, useAlert, useToast } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { useBackendModule } from '@/frontend/data';
import { usePluginCatalog, usePluginConnections } from '@/frontend/hooks/plugin';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { PluginDisconnectResult } from '@/shared/contracts/plugins';
import { PluginIdSchema, type PluginId } from '@/shared/data/types/plugin';

import { PluginIdentity } from '../components/PluginIdentity';
import { PluginPage } from '../components/PluginPage';
import { useRefreshPluginConnections } from '../useRefreshPluginConnections';

export function PluginDetailScreen() {
  const { pluginId } = useLocalSearchParams<{ pluginId: string }>();
  const parsed = PluginIdSchema.safeParse(pluginId);
  const { t } = useTranslation();
  if (!parsed.success) return <ContentState.Empty title={t('plugins.notFound')} />;
  return <PluginDetail key={parsed.data} pluginId={parsed.data} />;
}

function PluginDetail({ pluginId }: { pluginId: PluginId }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const plugins = useBackendModule('plugins');
  const catalog = usePluginCatalog();
  const connections = usePluginConnections();
  const refresh = useRefreshPluginConnections();
  const [disconnectResult, setDisconnectResult] = useState<PluginDisconnectResult | null>(null);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const connection = connections.data?.find((item) => item.pluginId === pluginId);
  const entry = catalog.data?.find((item) => item.id === pluginId);
  const name = entry ? t(`plugins.catalog.${pluginId}.name`) : pluginId;
  const connectionStatus = connection?.authorization?.status ?? 'connected';
  const managementUrl = connection?.authorization?.managementUrl;
  const isLoading = catalog.isLoading || connections.isLoading;
  const hasLoadError =
    (catalog.isError && !catalog.data) || (connections.isError && !connections.data);

  async function disconnect() {
    setIsDisconnecting(true);
    try {
      const result = await plugins.disconnect(pluginId);
      setDisconnectResult(result);
      await refresh();
      toast.show({ label: t('plugins.disconnected'), variant: 'success' });
      if (!entry) router.back();
    } catch {
      toast.show({ label: t('plugins.disconnectFailed'), variant: 'danger' });
    } finally {
      setIsDisconnecting(false);
    }
  }

  return (
    <>
      <RouteHeader
        title={name}
        rightActions={
          connection
            ? [
                {
                  key: 'connection-actions',
                  nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
                  type: 'menu',
                  icon: EllipsisIcon,
                  accessibilityLabel: t('common.more'),
                  disabled: isDisconnecting,
                  testID: 'plugin-connection-actions',
                  items: [
                    ...(managementUrl
                      ? [
                          {
                            id: 'manage-authorization',
                            label: t('plugins.authorization.manageAuthorization'),
                            onPress: () => void openExternalUrl(managementUrl),
                          },
                        ]
                      : []),
                    {
                      id: 'plugin-disconnect',
                      label: t('plugins.disconnect'),
                      destructive: true,
                      disabled: isDisconnecting,
                      onPress: () =>
                        alert.confirm({
                          title: t('plugins.disconnectTitle', { name }),
                          description: t('plugins.disconnectMessage'),
                          confirmLabel: t('plugins.disconnect'),
                          role: 'destructive',
                          onConfirm: () => void disconnect(),
                        }),
                    },
                  ],
                },
              ]
            : undefined
        }
      />
      <PluginPage
        testID={`plugin-detail-${pluginId}`}
        footer={
          hasLoadError ? (
            <Button
              size="lg"
              onPress={() => void Promise.all([catalog.refetch(), connections.refetch()])}
            >
              {t('common.retry')}
            </Button>
          ) : entry && !isLoading ? (
            <Button
              size="lg"
              disabled={isDisconnecting}
              onPress={() =>
                router.push({ pathname: '/plugins/[pluginId]/connect', params: { pluginId } })
              }
              testID={connection ? 'plugin-reconnect' : 'plugin-add'}
            >
              {t(connection ? 'plugins.reconnect' : 'plugins.connect')}
            </Button>
          ) : null
        }
      >
        {isLoading ? (
          <ContentState.Loading title={t('plugins.loading')} />
        ) : hasLoadError ? (
          <ContentState.Error title={t('plugins.loadFailed')} />
        ) : !entry && !connection ? (
          <ContentState.Empty title={t('plugins.notFound')} />
        ) : (
          <>
            {entry ? (
              <PluginIdentity entry={entry} />
            ) : (
              <ContentStack gap="compact">
                <Typography.SectionTitle>{name}</Typography.SectionTitle>
                <Typography.Description>
                  {t('plugins.unavailableDescription')}
                </Typography.Description>
              </ContentStack>
            )}
            {connection ? (
              <View className="gap-3 rounded-2xl bg-secondary p-5">
                <Inline gap="compact">
                  {connectionStatus === 'connected' ? (
                    <CheckIcon className="size-4 text-success" />
                  ) : (
                    <CircleAlertIcon className="size-4 text-error" />
                  )}
                  <Text
                    className={
                      connectionStatus === 'connected'
                        ? 'text-sm font-medium text-success'
                        : 'text-sm font-medium text-error'
                    }
                  >
                    {t(`plugins.connectionStatus.${connectionStatus}`)}
                  </Text>
                </Inline>
                <Typography.Heading>{connection.accountLabel}</Typography.Heading>
                {connection.authorization?.reason ? (
                  <Typography.Description>
                    {t(`plugins.errors.${connection.authorization.reason}`)}
                  </Typography.Description>
                ) : null}
              </View>
            ) : null}
            {disconnectResult?.revocation === 'unconfirmed' && !connection ? (
              <ContentStack gap="item">
                <Typography.Description>
                  {t('plugins.authorization.revocationUnconfirmed')}
                </Typography.Description>
                {disconnectResult.managementUrl ? (
                  <Button
                    variant="outline"
                    onPress={() => void openExternalUrl(disconnectResult.managementUrl!)}
                  >
                    {t('plugins.authorization.manageAuthorization')}
                  </Button>
                ) : null}
              </ContentStack>
            ) : null}
            {entry ? (
              <>
                <ContentStack gap="item">
                  <Typography.Body accessibilityRole="header" emphasis="strong">
                    {t('plugins.capabilities')}
                  </Typography.Body>
                  <Typography.Body>{t(`plugins.catalog.${pluginId}.description`)}</Typography.Body>
                </ContentStack>
                <ContentStack gap="group">
                  <Typography.Body accessibilityRole="header" emphasis="strong">
                    {t('plugins.examples.title')}
                  </Typography.Body>
                  <Typography.Body>
                    {t(`plugins.catalog.${pluginId}.examples.first`)}
                  </Typography.Body>
                  <Typography.Body>
                    {t(`plugins.catalog.${pluginId}.examples.second`)}
                  </Typography.Body>
                  <Typography.Description>{t('plugins.usage')}</Typography.Description>
                </ContentStack>
                <ContentStack gap="item">
                  <Typography.Body accessibilityRole="header" emphasis="strong">
                    {t('plugins.privacy')}
                  </Typography.Body>
                  <Typography.Description>
                    {t(`plugins.catalog.${pluginId}.access`)}
                  </Typography.Description>
                  <Typography.Description>{t('plugins.privacyDescription')}</Typography.Description>
                  <Inline align="start" gap="group" wrap>
                    <Button
                      size="inline"
                      icon={<SquareArrowOutUpRightIcon />}
                      variant="link"
                      onPress={() => void openExternalUrl(entry.links.website)}
                    >
                      {t('plugins.website')}
                    </Button>
                    <Button
                      size="inline"
                      icon={<SquareArrowOutUpRightIcon />}
                      variant="link"
                      onPress={() => void openExternalUrl(entry.links.privacy)}
                    >
                      {t('plugins.privacyPolicy')}
                    </Button>
                  </Inline>
                </ContentStack>
              </>
            ) : null}
          </>
        )}
      </PluginPage>
    </>
  );
}
