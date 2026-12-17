import {
  DEFAULT_BROWSER_HOME_URL,
  resolveUserAgentPolicy,
  type BrowserBookmark,
  type UserAgentMode,
} from '@cherrystudio/agent-browser';
import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import {
  Button,
  ContentState,
  Input,
  Surface,
  Typography,
  WebSurface,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { ContentStack, Inline, PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebView, WebViewNavigation } from 'react-native-webview';

import { RouteHeader } from '@/frontend/appShell/header';
import { useBackendModule } from '@/frontend/data';
import { resolveBrowserPlatform, useAgentBrowserState } from '@/frontend/hooks/agentBrowser';

import { BrowserBookmarksSheet } from './components/BrowserBookmarksSheet';
import { BrowserChannelsSheet } from './components/BrowserChannelsSheet';
import { BrowserTabsSheet } from './components/BrowserTabsSheet';

const ORIGIN_WHITELIST = ['https://*', 'http://*'];
const NEXT_UA_MODE: Record<UserAgentMode, UserAgentMode> = {
  auto: 'desktop',
  desktop: 'mobile',
  mobile: 'auto',
};

type ActiveSheet = 'tabs' | 'bookmarks' | 'channels' | null;

/**
 * Persistent-login in-app WebView Agent Browser with minimal 2-bar mobile chrome:
 * a quiet 2-action RouteHeader (channels + tabs) and a single sleek pill address bar
 * ([←] [URL] [↻] [Bookmarks] [UA]) to maximize the web viewport.
 */
export function AgentBrowserScreen() {
  const { t } = useTranslation();
  const agentBrowser = useBackendModule('agentBrowser');
  const state = useAgentBrowserState();
  const webViewRef = useRef<WebView>(null);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [addressDraft, setAddressDraft] = useState<{ tabId: string; text: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const activeTab = useMemo(
    () => state.tabs.find((tab) => tab.id === state.activeTabId) ?? state.tabs[0],
    [state.activeTabId, state.tabs],
  );
  const activeChannel = useMemo(
    () =>
      activeTab.siteId
        ? state.channels.find((channel) => channel.siteId === activeTab.siteId)
        : undefined,
    [activeTab.siteId, state.channels],
  );
  // Rest = Silent: hide the sign-in confirmation strip once this channel is signed in.
  const showSignInHint = Boolean(activeChannel && activeChannel.state !== 'signed_in');

  const platform = resolveBrowserPlatform();
  const uaPolicy = useMemo(
    () => resolveUserAgentPolicy(activeTab.sourceUri, activeTab.uaMode, platform),
    [activeTab.sourceUri, activeTab.uaMode, platform],
  );
  const webViewSource = useMemo(() => ({ uri: activeTab.sourceUri }), [activeTab.sourceUri]);

  const addressValue =
    addressDraft && addressDraft.tabId === activeTab.id ? addressDraft.text : activeTab.url;

  const handleSubmitAddress = useCallback(() => {
    const trimmed = addressValue.trim();
    if (!trimmed) return;
    setLoadFailed(false);
    setAddressDraft(null);
    agentBrowser.navigateTab(activeTab.id, trimmed);
  }, [activeTab.id, addressValue, agentBrowser]);

  const handleToggleUa = useCallback(() => {
    triggerHaptic('selection');
    agentBrowser.setTabUaMode(activeTab.id, NEXT_UA_MODE[activeTab.uaMode]);
  }, [activeTab.id, activeTab.uaMode, agentBrowser]);

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      if (!navState.url) return;
      agentBrowser.updateTab(activeTab.id, {
        url: navState.url,
        title: navState.title || activeTab.title,
        canGoBack: navState.canGoBack,
        canGoForward: navState.canGoForward,
        isLoading: navState.loading,
      });
    },
    [activeTab.id, activeTab.title, agentBrowser],
  );

  const handleOpenBookmark = useCallback(
    (bookmark: BrowserBookmark) => {
      setLoadFailed(false);
      setAddressDraft(null);
      agentBrowser.navigateTab(activeTab.id, bookmark.url, {
        title: bookmark.title,
        uaMode: bookmark.preferredUaMode ?? 'auto',
      });
    },
    [activeTab.id, agentBrowser],
  );

  const handleOpenChannelUrl = useCallback(
    (url: string, title: string, desktop: boolean) => {
      setLoadFailed(false);
      setAddressDraft(null);
      agentBrowser.openTab(url, {
        title,
        uaMode: desktop ? 'desktop' : 'auto',
        activate: true,
      });
    },
    [agentBrowser],
  );

  const handleAddBookmark = useCallback(
    (title: string, url: string) => {
      agentBrowser.addBookmark({ title, url, category: 'custom' });
    },
    [agentBrowser],
  );

  const uaLabel =
    activeTab.uaMode === 'auto'
      ? uaPolicy.effectiveKind === 'desktop'
        ? t('browser.ua.autoDesktop')
        : t('browser.ua.autoMobile')
      : activeTab.uaMode === 'desktop'
        ? t('browser.ua.desktop')
        : t('browser.ua.mobile');

  const rightActions = useMemo(
    () => [
      {
        accessibilityLabel: t('browser.channels.title'),
        icon: CircleUserRoundIcon,
        key: 'browser-channels',
        onPress: () => setActiveSheet('channels'),
        testID: 'browser-channels-button',
        type: 'icon' as const,
      },
      {
        accessibilityLabel: t('browser.tabs.title', { count: state.tabs.length }),
        icon: CopyIcon,
        key: 'browser-tabs',
        onPress: () => setActiveSheet('tabs'),
        testID: 'browser-tabs-button',
        type: 'icon' as const,
      },
    ],
    [state.tabs.length, t],
  );

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('browser.title')} />
      <PageContainer flex gutter="none" surface="background">
        <ContentStack gap="tight" size="viewport">
          <PageContainer gutter="compact">
            <Surface shape="pill" tone="chrome">
              <PageContainer gutter="compact">
                <Inline gap="tight">
                  <Button
                    accessibilityLabel={t('browser.nav.back')}
                    disabled={!activeTab.canGoBack}
                    icon={<ArrowLeftIcon />}
                    onPress={() => webViewRef.current?.goBack()}
                    size="xs"
                    variant="ghost"
                    testID="browser-back-button"
                  />
                  <ContentStack size="remaining">
                    <Input
                      accessibilityLabel={t('browser.addressPlaceholder')}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      onChangeText={(text) => setAddressDraft({ tabId: activeTab.id, text })}
                      onSubmitEditing={handleSubmitAddress}
                      placeholder={t('browser.addressPlaceholder')}
                      returnKeyType="go"
                      testID="browser-address-input"
                      value={addressValue}
                      variant="bare"
                    />
                  </ContentStack>
                  <Button
                    accessibilityLabel={t('browser.nav.reload')}
                    icon={<RefreshCwIcon />}
                    onPress={() => {
                      setLoadFailed(false);
                      webViewRef.current?.reload();
                    }}
                    size="xs"
                    variant="ghost"
                    testID="browser-reload-button"
                  />
                  <Button
                    accessibilityLabel={t('browser.bookmarks.title')}
                    icon={<GlobeIcon />}
                    onPress={() => setActiveSheet('bookmarks')}
                    size="xs"
                    variant="ghost"
                    testID="browser-bookmarks-button"
                  />
                  <Button
                    accessibilityLabel={uaLabel}
                    icon={<MonitorIcon />}
                    onPress={handleToggleUa}
                    size="xs"
                    variant={uaPolicy.effectiveKind === 'desktop' ? 'secondary' : 'ghost'}
                    testID="browser-ua-toggle"
                  />
                </Inline>
              </PageContainer>
            </Surface>
          </PageContainer>

          {showSignInHint && activeChannel ? (
            <PageContainer gutter="compact">
              <Inline gap="compact" justify="between">
                <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
                  {t('browser.persistentSessionHint')}
                </Typography.Caption>
                <Button
                  onPress={() => {
                    triggerHaptic('success');
                    agentBrowser.markChannelSignedIn(activeChannel.siteId);
                  }}
                  size="inline"
                  variant="link"
                  testID="browser-mark-signed-in"
                >
                  {t('browser.channels.markSignedIn')}
                </Button>
              </Inline>
            </PageContainer>
          ) : null}

          <ContentStack size="viewport">
            {loadFailed ? (
              <StateRegion placement="page" spacing="panel">
                <ContentState.Error
                  title={t('browser.loadErrorTitle')}
                  description={t('browser.loadErrorDescription')}
                  primaryAction={{
                    children: t('common.retry'),
                    onPress: () => {
                      setLoadFailed(false);
                      webViewRef.current?.reload();
                    },
                  }}
                />
              </StateRegion>
            ) : (
              <WebSurface
                key={`${activeTab.id}-${uaPolicy.effectiveKind}-${activeTab.navigationSequence}`}
                ref={webViewRef}
                surface="page"
                contentMode={uaPolicy.effectiveKind === 'desktop' ? 'desktop' : 'mobile'}
                domStorageEnabled
                incognito={false}
                javaScriptEnabled
                onError={() => setLoadFailed(true)}
                onNavigationStateChange={handleNavigationStateChange}
                originWhitelist={ORIGIN_WHITELIST}
                renderLoading={() => (
                  <StateRegion placement="cover" spacing="panel">
                    <ContentState.Loading title={t('browser.loading')} />
                  </StateRegion>
                )}
                sharedCookiesEnabled
                source={webViewSource}
                startInLoadingState
                thirdPartyCookiesEnabled
                userAgent={uaPolicy.userAgent}
              />
            )}
          </ContentStack>
        </ContentStack>
      </PageContainer>

      <BrowserTabsSheet
        activeTabId={activeTab.id}
        onClose={() => setActiveSheet(null)}
        onCloseTab={agentBrowser.closeTab}
        onNewTab={() => agentBrowser.openTab(DEFAULT_BROWSER_HOME_URL)}
        onSelectTab={agentBrowser.selectTab}
        open={activeSheet === 'tabs'}
        tabs={state.tabs}
      />

      <BrowserBookmarksSheet
        bookmarks={state.bookmarks}
        currentTitle={activeTab.title}
        currentUrl={activeTab.url}
        onAddCurrent={handleAddBookmark}
        onClose={() => setActiveSheet(null)}
        onOpenBookmark={handleOpenBookmark}
        onRemoveBookmark={agentBrowser.removeBookmark}
        open={activeSheet === 'bookmarks'}
      />

      <BrowserChannelsSheet
        channels={state.channels}
        onClearChannel={agentBrowser.clearChannelSession}
        onClose={() => setActiveSheet(null)}
        onOpenChannelUrl={handleOpenChannelUrl}
        open={activeSheet === 'channels'}
      />
    </>
  );
}
