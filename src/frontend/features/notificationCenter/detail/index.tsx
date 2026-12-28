import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, ScrollPage } from '@cherrystudio/ui/layout';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import { useAppUpdateActions, useAppUpdateDownload } from '@/frontend/appShell/appUpdate';
import {
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { RouteHeader } from '@/frontend/appShell/header';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useBackendModule } from '@/frontend/data';
import { useCloud } from '@/frontend/hooks/useCloud';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { AppUpdateChannel } from '@/shared/contracts/appUpdate';

import { useNotifications } from '../hooks/useNotifications';
import {
  getNotificationSourceLabel,
  getNotificationTitle,
  isMarkdownNotificationBody,
} from '../utils/notificationPresentation';

function openNotificationLink(url: string) {
  if (/^(?:https?:\/\/|mailto:)/i.test(url)) void openExternalUrl(url);
}

function SubscriptionAction({ scope }: { scope: string }) {
  const { t } = useI18n();
  const notifications = useBackendModule('notifications');
  const { state: account } = useAccount();
  const { state } = useCloud();
  const summary = selectCloudSubscriptionSummary(state, {
    includeModels: false,
    isEnterprise: account.isEnterprise,
  });
  const canUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: state.distributionChannel,
    billingState: state.billing,
  });
  if (
    !account.isSignedIn ||
    account.isEnterprise ||
    state.phase !== 'ready' ||
    state.account?.account.status !== 'active' ||
    (!summary.isSubscribed && !(summary.isEligible && canUpgrade))
  )
    return null;

  return (
    <Button
      testID="notification-subscription"
      variant="secondary"
      onPress={() => {
        if (notifications.getState().scope === scope)
          openSubscriptionSheet({ source: 'notifications' });
      }}
    >
      {t('notificationCenter.subscription')}
    </Button>
  );
}

function AppUpdateAction({
  channel,
  releaseId,
  scope,
}: {
  channel: AppUpdateChannel;
  releaseId: string;
  scope: string;
}) {
  const { t } = useI18n();
  const notifications = useBackendModule('notifications');
  const appUpdate = useBackendModule('appUpdate');
  const { check } = useAppUpdateActions();
  const download = useAppUpdateDownload(appUpdate);
  if (!appUpdate.isEnabled || appUpdate.channel !== channel) return null;

  const sameRelease = download.status !== 'idle' && download.release.id === releaseId;
  const label =
    sameRelease && download.status === 'ready'
      ? t('appUpdate.install')
      : sameRelease && (download.status === 'downloading' || download.status === 'verifying')
        ? t(download.status === 'verifying' ? 'appUpdate.verifying' : 'appUpdate.downloading')
        : t('notificationCenter.updateNow');

  return (
    <Button
      testID="notification-app-update"
      variant="secondary"
      onPress={() => {
        if (notifications.getState().scope === scope) void check({ releaseId });
      }}
    >
      {label}
    </Button>
  );
}

export function NotificationDetailScreen() {
  const { t, format } = useI18n();
  const params = useLocalSearchParams<{ id?: string; scope?: string }>();
  const id = getSingleRouteParam(params.id);
  const router = useRouter();
  const { scope, items, loading, markRead } = useNotifications();
  const item =
    scope && scope === params.scope ? items?.find((entry) => entry.id === id) : undefined;

  useFocusEffect(
    useCallback(() => {
      if (loading) return;
      if (!item) {
        router.dismissTo('/notifications');
        return;
      }
      if (!item.read) markRead([item.id]);
    }, [item, loading, markRead, router]),
  );

  const hasBody = Boolean(item?.body.trim());
  const markdown = item ? isMarkdownNotificationBody(item) : false;
  return (
    <>
      <RouteHeader title={t('notificationCenter.detail')} />
      {item ? (
        <ScrollPage gap="section" testID="notification-detail">
          <ContentStack gap="compact">
            <Typography.SectionTitle selectable>
              {getNotificationTitle(item, t)}
            </Typography.SectionTitle>
            <Typography.Description>
              {getNotificationSourceLabel(item, t)}
              {' · '}
              {format.date(item.createdAt, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </Typography.Description>
          </ContentStack>
          {hasBody ? (
            markdown ? (
              <MarkdownText
                markdown={item.body.replace(/!\[/g, '[')}
                onLinkPress={openNotificationLink}
              />
            ) : (
              <Typography.Body selectable>{item.body}</Typography.Body>
            )
          ) : item.source === 'app_update' ? (
            <Typography.Body>
              {item.appUpdate?.active
                ? t('notificationCenter.appUpdateSummary')
                : t('notificationCenter.appUpdateNoNotes')}
            </Typography.Body>
          ) : (
            <Typography.Body selectable>{item.body}</Typography.Body>
          )}
          {item.action === 'open_subscription' && <SubscriptionAction scope={scope} />}
          {item.source === 'app_update' &&
            item.action === 'open_app_update' &&
            item.appUpdate?.active && (
              <AppUpdateAction
                channel={item.appUpdate.channel}
                releaseId={item.appUpdate.releaseId}
                scope={scope}
              />
            )}
        </ScrollPage>
      ) : (
        <ContentState.Loading />
      )}
    </>
  );
}
