import type { ChannelSessionStatus, SiteId, UserAgentMode } from '@cherrystudio/agent-browser';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import {
  Badge,
  BottomSheet,
  Section,
  SheetContent,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AgentBrowserModule } from '@/shared/contracts/agentBrowser';

/**
 * Page & Site Settings BottomSheet opened from the `AA` button in the Omni-bar:
 * User-Agent selection (Auto / Desktop / Mobile), current channel login state & cookie reset,
 * and current-page bookmark toggle.
 */
export function BrowserPageSettingsSheet({
  activeChannel,
  currentUrl,
  isBookmarked,
  isStartPage,
  onClearChannel,
  onClose,
  onMarkSignedIn,
  onSelectUaMode,
  onToggleBookmark,
  open,
  uaMode,
}: {
  open: boolean;
  uaMode: UserAgentMode;
  isStartPage: boolean;
  currentUrl: string;
  isBookmarked: boolean;
  activeChannel?: ChannelSessionStatus;
  onClose: () => void;
  onSelectUaMode: (mode: UserAgentMode) => void;
  onMarkSignedIn: (siteId: SiteId) => void;
  onClearChannel: AgentBrowserModule['clearChannelSession'];
  onToggleBookmark: () => void;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const [clearing, setClearing] = useState(false);

  const handleSelectMode = useCallback(
    (mode: UserAgentMode) => {
      triggerHaptic('selection');
      onSelectUaMode(mode);
    },
    [onSelectUaMode],
  );

  const handleClearCookies = useCallback(() => {
    if (!activeChannel) return;
    alert.confirm({
      title: t('browser.channels.clearConfirmTitle', { name: activeChannel.name }),
      description: t('browser.channels.clearConfirmBody', { domain: activeChannel.domain }),
      confirmLabel: t('browser.channels.clearAction'),
      cancelLabel: t('common.cancel'),
      role: 'destructive',
      onConfirm: () => {
        setClearing(true);
        void onClearChannel(activeChannel.siteId)
          .then((status) => {
            if (status === 'partial') {
              triggerHaptic('warning');
              toast.show({
                label: t('browser.channels.clearPartialToast', { name: activeChannel.name }),
                variant: 'warning',
              });
              return;
            }
            triggerHaptic('success');
            toast.show({
              label: t('browser.channels.clearedToast', { name: activeChannel.name }),
              variant: 'success',
            });
          })
          .catch(() => {
            triggerHaptic('error');
            toast.show({
              label: t('browser.channels.clearFailedToast', { name: activeChannel.name }),
              variant: 'danger',
            });
          })
          .finally(() => setClearing(false));
      },
    });
  }, [activeChannel, alert, onClearChannel, t, toast]);

  const channelStatusBadge = activeChannel ? (
    activeChannel.state === 'signed_in' ? (
      <Badge label={t('browser.channels.status.signedIn')} tone="positive" />
    ) : activeChannel.state === 'captcha_required' ? (
      <Badge label={t('browser.channels.status.verificationNeeded')} tone="warning" />
    ) : activeChannel.state === 'login_required' ? (
      <Badge label={t('browser.channels.status.loginRequired')} tone="warning" />
    ) : (
      <Badge label={t('browser.channels.status.unverified')} tone="neutral" />
    )
  ) : null;

  return (
    <BottomSheet
      open={open}
      size="medium"
      title={t('browser.pageSettings.title')}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      testID="browser-page-settings-sheet"
    >
      <SheetContent layout="sections">
        <Section title={t('browser.pageSettings.uaSection')} variant="grouped">
          <Section.RadioItem
            label={t('browser.pageSettings.uaAuto')}
            description={t('browser.pageSettings.uaAutoDescription')}
            leading={<GlobeIcon />}
            onPress={() => handleSelectMode('auto')}
            selected={uaMode === 'auto'}
            testID="browser-ua-option-auto"
          />
          <Section.RadioItem
            label={t('browser.ua.desktop')}
            leading={<MonitorIcon />}
            onPress={() => handleSelectMode('desktop')}
            selected={uaMode === 'desktop'}
            testID="browser-ua-option-desktop"
          />
          <Section.RadioItem
            label={t('browser.ua.mobile')}
            leading={<GlobeIcon />}
            onPress={() => handleSelectMode('mobile')}
            selected={uaMode === 'mobile'}
            testID="browser-ua-option-mobile"
          />
        </Section>

        {activeChannel ? (
          <Section title={t('browser.pageSettings.siteSessionSection')} variant="grouped">
            <Section.Item
              label={activeChannel.name}
              description={activeChannel.domain}
              trailing={channelStatusBadge}
            />
            {activeChannel.state !== 'signed_in' ? (
              <Section.Item
                label={t('browser.channels.markSignedIn')}
                description={t('browser.persistentSessionHint')}
                leading={<CircleCheckIcon />}
                onPress={() => {
                  triggerHaptic('success');
                  onMarkSignedIn(activeChannel.siteId);
                }}
                testID="browser-mark-signed-in"
              />
            ) : null}
            <Section.Item
              destructive
              disabled={clearing}
              label={t('browser.channels.clearAction')}
              leading={<Trash2Icon />}
              onPress={handleClearCookies}
              testID="browser-page-clear-cookies"
            />
          </Section>
        ) : null}

        {!isStartPage && currentUrl ? (
          <Section variant="grouped">
            <Section.Item
              label={
                isBookmarked
                  ? t('browser.pageSettings.removeBookmark')
                  : t('browser.bookmarks.saveCurrent')
              }
              leading={isBookmarked ? <Trash2Icon /> : <PlusIcon />}
              onPress={() => {
                triggerHaptic('selection');
                onToggleBookmark();
                onClose();
              }}
              testID="browser-page-toggle-bookmark"
            />
          </Section>
        ) : null}
      </SheetContent>
    </BottomSheet>
  );
}
