import type { ChannelSessionStatus, SiteId } from '@cherrystudio/agent-browser';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import {
  Badge,
  BottomSheet,
  Button,
  NoticeLine,
  Section,
  SheetContent,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AgentBrowserModule } from '@/shared/contracts/agentBrowser';

function ChannelStatusBadge({ state }: { state: ChannelSessionStatus['state'] }) {
  const { t } = useTranslation();
  if (state === 'signed_in') {
    return <Badge label={t('browser.channels.status.signedIn')} tone="positive" />;
  }
  if (state === 'captcha_required') {
    return <Badge label={t('browser.channels.status.verificationNeeded')} tone="warning" />;
  }
  if (state === 'login_required') {
    return <Badge label={t('browser.channels.status.loginRequired')} tone="warning" />;
  }
  return <Badge label={t('browser.channels.status.unverified')} tone="neutral" />;
}

export function BrowserChannelsSheet({
  channels,
  onClearChannel,
  onClose,
  onOpenChannelUrl,
  open,
}: {
  open: boolean;
  channels: readonly ChannelSessionStatus[];
  onClose: () => void;
  onOpenChannelUrl: (url: string, title: string, desktop: boolean) => void;
  onClearChannel: AgentBrowserModule['clearChannelSession'];
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const [clearingSiteId, setClearingSiteId] = useState<SiteId | null>(null);

  const handleClear = useCallback(
    (channel: ChannelSessionStatus) => {
      alert.confirm({
        title: t('browser.channels.clearConfirmTitle', { name: channel.name }),
        description: t('browser.channels.clearConfirmBody', { domain: channel.domain }),
        confirmLabel: t('browser.channels.clearAction'),
        cancelLabel: t('common.cancel'),
        role: 'destructive',
        onConfirm: () => {
          setClearingSiteId(channel.siteId);
          void onClearChannel(channel.siteId)
            .then((status) => {
              if (status === 'partial') {
                triggerHaptic('warning');
                toast.show({
                  label: t('browser.channels.clearPartialToast', { name: channel.name }),
                  variant: 'warning',
                });
                return;
              }
              triggerHaptic('success');
              toast.show({
                label: t('browser.channels.clearedToast', { name: channel.name }),
                variant: 'success',
              });
            })
            .catch(() => {
              triggerHaptic('error');
              toast.show({
                label: t('browser.channels.clearFailedToast', { name: channel.name }),
                variant: 'danger',
              });
            })
            .finally(() => {
              setClearingSiteId((current) => (current === channel.siteId ? null : current));
            });
        },
      });
    },
    [alert, onClearChannel, t, toast],
  );

  const p0Channels = channels.filter((channel) => channel.tier === 'p0');
  const p1Channels = channels.filter((channel) => channel.tier === 'p1');

  const renderChannelRow = (channel: ChannelSessionStatus) => (
    <Section.Item
      key={channel.siteId}
      label={channel.name}
      description={channel.domain}
      leading={<CircleUserRoundIcon />}
      onPress={() => {
        triggerHaptic('selection');
        onOpenChannelUrl(channel.loginUrl, channel.name, false);
        onClose();
      }}
      testID={`browser-channel-row-${channel.siteId}`}
      trailing={
        <Inline gap="compact">
          <ChannelStatusBadge state={channel.state} />
          <Button
            accessibilityLabel={t('browser.channels.clearAction')}
            disabled={clearingSiteId === channel.siteId}
            icon={<Trash2Icon />}
            loading={clearingSiteId === channel.siteId}
            onPress={() => handleClear(channel)}
            size="xs"
            variant="ghost"
            testID={`browser-channel-clear-${channel.siteId}`}
          />
        </Inline>
      }
    />
  );

  return (
    <BottomSheet
      open={open}
      size="large"
      title={t('browser.channels.title')}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      testID="browser-channels-sheet"
    >
      <SheetContent layout="sections">
        <ContentStack gap="item">
          <NoticeLine tone="info" text={t('browser.channels.privacyNotice')} />
          <Section title={t('browser.channels.primarySection')} variant="grouped">
            {p0Channels.map(renderChannelRow)}
          </Section>
          <Section title={t('browser.channels.secondarySection')} variant="grouped">
            {p1Channels.map(renderChannelRow)}
          </Section>
        </ContentStack>
      </SheetContent>
    </BottomSheet>
  );
}
