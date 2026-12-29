import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, ScrollPage } from '@cherrystudio/ui/layout';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import { useAppUpdateNotifications } from '@/frontend/appShell/appUpdate';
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

import { useNotifications } from '../hooks/useNotifications';

function openAnnouncementLink(url: string) {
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

function AppUpdateAction({ scope }: { scope: string }) {
  const { t } = useI18n();
  const notifications = useBackendModule('notifications');
  const { isEnabled, openUpdate } = useAppUpdateNotifications();
  if (!isEnabled) return null;

  return (
    <Button
      testID="notification-app-update"
      variant="secondary"
      onPress={() => {
        if (notifications.getState().scope === scope) void openUpdate();
      }}
    >
      {t('notificationCenter.updateNow')}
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

  const sourceLabel =
    item?.source === 'announcement'
      ? t('notificationCenter.official')
      : item?.source === 'app_update'
        ? t('notificationCenter.appUpdate')
        : 'Cherry Cloud';
  const markdown =
    item?.source === 'announcement' || (item?.source === 'app_update' && item.markdown);
  const hasBody = Boolean(item?.body.trim());
  return (
    <>
      <RouteHeader title={t('notificationCenter.detail')} />
      {item ? (
        <ScrollPage gap="section" testID="notification-detail">
          <ContentStack gap="compact">
            <Typography.SectionTitle selectable>{item.title}</Typography.SectionTitle>
            <Typography.Description>
              {sourceLabel}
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
                onLinkPress={openAnnouncementLink}
              />
            ) : (
              <Typography.Body selectable>{item.body}</Typography.Body>
            )
          ) : item.source === 'app_update' ? (
            <Typography.Body>
              {item.action === 'open_app_update'
                ? t('notificationCenter.appUpdateSummary')
                : t('notificationCenter.appUpdateNoNotes')}
            </Typography.Body>
          ) : (
            <Typography.Body selectable>{item.body}</Typography.Body>
          )}
          {item.action === 'open_subscription' && <SubscriptionAction scope={scope} />}
          {item.action === 'open_app_update' && <AppUpdateAction scope={scope} />}
        </ScrollPage>
      ) : (
        <ContentState.Loading />
      )}
    </>
  );
}
