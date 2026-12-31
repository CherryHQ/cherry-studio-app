import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import SquareArrowOutUpRightIcon from '@cherrystudio/app-icons/icons/square-arrow-out-up-right';
import {
  Button,
  ContentState,
  DisclosureChevron,
  DisclosurePanel,
  Typography,
  useAlert,
  useToast,
  Glyph,
  Section,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { useBackendModule } from '@/frontend/data';
import { usePluginCatalog, usePluginConnections } from '@/frontend/hooks/plugin';
import { useRefreshPluginConnections } from '@/frontend/hooks/plugin/useRefreshPluginConnections';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { PluginDisconnectResult } from '@/shared/contracts/plugins';
import { PluginIdSchema, type PluginId } from '@/shared/data/types/plugin';

import { PluginIdentity } from '../components/PluginIdentity';
import { PluginPage } from '../components/PluginPage';

export function PluginDetailScreen() {
  const { pluginId } = useLocalSearchParams<{ pluginId: string }>();
  const parsed = PluginIdSchema.safeParse(pluginId);
  const { t } = useI18n();
  if (!parsed.success) return <ContentState.Empty title={t('plugins.notFound')} />;
  return <PluginDetail key={parsed.data} pluginId={parsed.data} />;
}

function PluginDetail({ pluginId }: { pluginId: PluginId }) {
  const { t } = useI18n();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const plugins = useBackendModule('plugins');
  const catalog = usePluginCatalog();
  const connections = usePluginConnections();
  const refresh = useRefreshPluginConnections();
  const [disconnectResult, setDisconnectResult] = useState<PluginDisconnectResult | null>(null);
  const [expanded, setExpanded] = useState<'examples' | 'privacy'>();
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
              <PluginIdentity
                entry={entry}
                description={t(`plugins.catalog.${pluginId}.description`)}
              />
            ) : (
              <ContentStack gap="compact">
                <Typography.SectionTitle>{name}</Typography.SectionTitle>
                <Typography.Description>
                  {t('plugins.unavailableDescription')}
                </Typography.Description>
              </ContentStack>
            )}
            {connection ? (
              <Section.Callout>
                <Inline gap="compact">
                  {connectionStatus === 'connected' ? (
                    <Glyph icon={CheckIcon} tone="success" />
                  ) : (
                    <Glyph icon={CircleAlertIcon} tone="error" />
                  )}
                  <Typography.Compact
                    emphasis="medium"
                    tone={connectionStatus === 'connected' ? 'success' : 'error'}
                  >
                    {t(`plugins.connectionStatus.${connectionStatus}`)}
                  </Typography.Compact>
                </Inline>
                <Typography.Heading>{connection.accountLabel}</Typography.Heading>
                {connection.authorization?.reason ? (
                  <Typography.Description>
                    {t(`plugins.errors.${connection.authorization.reason}`)}
                  </Typography.Description>
                ) : null}
              </Section.Callout>
            ) : null}
            {disconnectResult?.revocation === 'unconfirmed' && !connection ? (
              <ContentStack gap="item">
                <Typography.Description>
                  {t('plugins.authorization.revocationUnconfirmed')}
                </Typography.Description>
                {disconnectResult.managementUrl ? (
                  <Button
                    variant="secondary"
                    onPress={() => void openExternalUrl(disconnectResult.managementUrl!)}
                  >
                    {t('plugins.authorization.manageAuthorization')}
                  </Button>
                ) : null}
              </ContentStack>
            ) : null}
            {entry ? (
              <Section separators={false}>
                <Section.Item
                  label={t('plugins.examples.title')}
                  accessibilityState={{ expanded: expanded === 'examples' }}
                  onPress={() => setExpanded(expanded === 'examples' ? undefined : 'examples')}
                  trailing={<DisclosureChevron expanded={expanded === 'examples'} />}
                  showChevron={false}
                  testID="plugin-examples"
                />
                <DisclosurePanel expanded={expanded === 'examples'}>
                  <Typography.Body>
                    {t(`plugins.catalog.${pluginId}.examples.first`)}
                  </Typography.Body>
                  <Typography.Body>
                    {t(`plugins.catalog.${pluginId}.examples.second`)}
                  </Typography.Body>
                </DisclosurePanel>
                <Section.Item
                  label={t('plugins.privacy')}
                  accessibilityState={{ expanded: expanded === 'privacy' }}
                  onPress={() => setExpanded(expanded === 'privacy' ? undefined : 'privacy')}
                  trailing={<DisclosureChevron expanded={expanded === 'privacy'} />}
                  showChevron={false}
                  testID="plugin-privacy"
                />
                <DisclosurePanel expanded={expanded === 'privacy'}>
                  <Typography.Description>
                    {t(`plugins.catalog.${pluginId}.access`)}
                  </Typography.Description>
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
                </DisclosurePanel>
              </Section>
            ) : null}
          </>
        )}
      </PluginPage>
    </>
  );
}
