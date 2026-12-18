import {
  formatBrowserHostname,
  isBrowserStartPageUrl,
  resolveUserAgentPolicy,
  type BrowserPlatform,
  type BrowserTab,
  type ChannelSessionStatus,
} from '@cherrystudio/agent-browser';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  BottomSheet,
  BrowserChrome,
  Button,
  SheetContent,
  type BrowserChromeTabCard,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { PageContainer } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

function resolveTabMonogram(title: string, hostname: string): string {
  const source = (title || hostname).trim();
  if (!source) return '·';
  return source.slice(0, 1).toUpperCase();
}

/** 2-column visual multi-tab switcher sheet replacing flat list rows. */
export function BrowserTabsSheet({
  activeTabId,
  channels,
  onClose,
  onCloseTab,
  onNewTab,
  onSelectTab,
  open,
  platform,
  tabs,
}: {
  open: boolean;
  tabs: readonly BrowserTab[];
  channels: readonly ChannelSessionStatus[];
  activeTabId: string;
  platform: BrowserPlatform;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
}) {
  const { t } = useTranslation();

  const tabCards = useMemo<readonly BrowserChromeTabCard[]>(() => {
    const signedInSites = new Set(
      channels.filter((channel) => channel.state === 'signed_in').map((channel) => channel.siteId),
    );
    return tabs.map((tab) => {
      const isStartPage = isBrowserStartPageUrl(tab.sourceUri);
      const hostname = formatBrowserHostname(tab.url);
      const uaPolicy = resolveUserAgentPolicy(tab.sourceUri, tab.uaMode, platform);
      return {
        id: tab.id,
        title: tab.title || hostname,
        hostname,
        monogram: resolveTabMonogram(tab.title, hostname),
        isStartPage,
        isActive: tab.id === activeTabId,
        isDesktopUa: !isStartPage && uaPolicy.effectiveKind === 'desktop',
        isSignedIn: Boolean(tab.siteId && signedInSites.has(tab.siteId)),
      };
    });
  }, [activeTabId, channels, platform, tabs]);

  const gridLabels = useMemo(
    () => ({
      startPage: t('browser.startPage.title'),
      desktop: t('browser.ua.desktopShort'),
      signedIn: t('browser.channels.status.signedIn'),
      closeTab: t('browser.tabs.closeTab'),
    }),
    [t],
  );

  return (
    <BottomSheet
      open={open}
      size="large"
      title={t('browser.tabs.title', { count: tabs.length })}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      testID="browser-tabs-sheet"
      footer={
        <PageContainer gutter="default">
          <Button
            icon={<PlusIcon />}
            onPress={() => {
              triggerHaptic('light');
              onNewTab();
              onClose();
            }}
            size="lg"
            testID="browser-tabs-new-button"
          >
            {t('browser.tabs.newTab')}
          </Button>
        </PageContainer>
      }
    >
      <SheetContent layout="sections">
        <BrowserChrome.TabGrid
          labels={gridLabels}
          onCloseTab={onCloseTab}
          onSelectTab={(tabId) => {
            onSelectTab(tabId);
            onClose();
          }}
          tabs={tabCards}
        />
      </SheetContent>
    </BottomSheet>
  );
}
