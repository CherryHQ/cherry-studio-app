import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, ScrollPage } from '@cherrystudio/ui/layout';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import {
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { RouteHeader } from '@/frontend/appShell/header';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useBackendModule } from '@/frontend/data';
import { useCloud } from '@/frontend/hooks/useCloud';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { useNotifications } from '../hooks/useNotifications';

function openAnnouncementLink(url: string) {
  if (/^(?:https?:\/\/|mailto:)/i.test(url)) void openExternalUrl(url);
}

function SubscriptionAction({ scope }: { scope: string }) {
  const { t } = useTranslation();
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

export function NotificationDetailScreen() {
  const { t, i18n } = useTranslation();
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

  const official = item?.source === 'announcement';
  return (
    <>
      <RouteHeader title={t('notificationCenter.detail')} />
      {item ? (
        <ScrollPage gap="section" testID="notification-detail">
          <ContentStack gap="compact">
            <Typography.SectionTitle selectable>{item.title}</Typography.SectionTitle>
            <Typography.Description>
              {official ? t('notificationCenter.official') : 'Cherry Cloud'}
              {' · '}
              {new Intl.DateTimeFormat(i18n.resolvedLanguage, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(item.createdAt)}
            </Typography.Description>
          </ContentStack>
          {official ? (
            <MarkdownText
              markdown={item.body.replace(/!\[/g, '[')}
              onLinkPress={openAnnouncementLink}
            />
          ) : (
            <Typography.Body selectable>{item.body}</Typography.Body>
          )}
          {item.action === 'open_subscription' && <SubscriptionAction scope={scope} />}
        </ScrollPage>
      ) : (
        <ContentState.Loading />
      )}
    </>
  );
}
