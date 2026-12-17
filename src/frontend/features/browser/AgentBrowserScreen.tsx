import {
  BROWSER_START_PAGE_URL,
  formatBrowserHostname,
  isBrowserStartPageUrl,
  QUICK_DIAL_BOOKMARK_IDS,
  resolveUserAgentPolicy,
  type BrowserBookmark,
  type SiteId,
  type UserAgentMode,
} from '@cherrystudio/agent-browser';
import {
  BrowserChrome,
  ContentState,
  SurfaceStatusBar,
  WebSurface,
  type BrowserChromeQuickDialItem,
} from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebView, WebViewNavigation } from 'react-native-webview';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell';
import { useBackendModule } from '@/frontend/data';
import { resolveBrowserPlatform, useAgentBrowserState } from '@/frontend/hooks/agentBrowser';

import { BrowserBookmarksSheet } from './components/BrowserBookmarksSheet';
import { BrowserChannelsSheet } from './components/BrowserChannelsSheet';
import { BrowserMoreSheet } from './components/BrowserMoreSheet';
import { BrowserPageSettingsSheet } from './components/BrowserPageSettingsSheet';
import { BrowserTabsSheet } from './components/BrowserTabsSheet';

const ORIGIN_WHITELIST = ['https://*', 'http://*'];
const PORTAL_MONOGRAMS: Partial<Record<SiteId, string>> = {
  xiaohongshu: '红',
  zhihu: '知',
  bilibili: 'B',
  x: '𝕏',
  reddit: 'R',
  youtube: '▶',
  weibo: '微',
  douban: '豆',
  jike: '即',
  'wechat-mp': '公',
  v2ex: 'V2',
};

type ActiveSheet = 'tabs' | 'bookmarks' | 'channels' | 'pageSettings' | 'more' | null;

function resolveMonogram(title: string, siteId?: SiteId): string {
  if (siteId && PORTAL_MONOGRAMS[siteId]) return PORTAL_MONOGRAMS[siteId];
  return title.trim().slice(0, 1).toUpperCase() || '·';
}

/**
 * Full-bleed Safari/Arc-grade persistent-login Agent Browser:
 * - Zero Settings header (headerShown: false) with razor-thin 2px top loading hairline;
 * - Native Quick-Dial Start Page with 4-column portal grid + quiet signed-in session dots;
 * - Thumb-zone Bottom Pill Omni-bar (AA page settings, centered lock/hostname, reload/stop)
 *   and classic 5-slot mobile browser toolbar (←, →, ✦, [N] visual tab grid, ···).
 */
export function AgentBrowserScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const agentBrowser = useBackendModule('agentBrowser');
  const state = useAgentBrowserState();
  const dockClearance = useRootNavigationDockClearance();
  const webViewRef = useRef<WebView>(null);
  const pendingMoreActionRef = useRef<'bookmarks' | 'channels' | 'closeBrowser' | null>(null);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [failedNavigationKey, setFailedNavigationKey] = useState<string | null>(null);

  const activeTab = useMemo(
    () => state.tabs.find((tab) => tab.id === state.activeTabId) ?? state.tabs[0],
    [state.activeTabId, state.tabs],
  );
  const navigationKey = `${activeTab.id}:${activeTab.navigationSequence}`;
  const loadFailed = failedNavigationKey === navigationKey;
  const isStartPage = isBrowserStartPageUrl(activeTab.sourceUri);
  const platform = resolveBrowserPlatform();
  const uaPolicy = useMemo(
    () => resolveUserAgentPolicy(activeTab.sourceUri, activeTab.uaMode, platform),
    [activeTab.sourceUri, activeTab.uaMode, platform],
  );
  const webViewSource = useMemo(() => ({ uri: activeTab.sourceUri }), [activeTab.sourceUri]);

  const activeChannel = useMemo(
    () =>
      activeTab.siteId
        ? state.channels.find((channel) => channel.siteId === activeTab.siteId)
        : undefined,
    [activeTab.siteId, state.channels],
  );
  const signedInSites = useMemo(
    () =>
      new Set(
        state.channels
          .filter((channel) => channel.state === 'signed_in')
          .map((channel) => channel.siteId),
      ),
    [state.channels],
  );
  const currentBookmark = useMemo(
    () => state.bookmarks.find((item) => item.url === activeTab.url),
    [activeTab.url, state.bookmarks],
  );

  const quickDialItems = useMemo<readonly BrowserChromeQuickDialItem[]>(() => {
    const byId = new Map(state.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
    return QUICK_DIAL_BOOKMARK_IDS.flatMap((id) => {
      const bookmark = byId.get(id);
      if (!bookmark) return [];
      return [
        {
          id: bookmark.id,
          title: bookmark.title,
          monogram: resolveMonogram(bookmark.title, bookmark.siteId),
          url: bookmark.url,
          signedIn: Boolean(bookmark.siteId && signedInSites.has(bookmark.siteId)),
        },
      ];
    });
  }, [signedInSites, state.bookmarks]);

  const savedBookmarkItems = useMemo<readonly BrowserChromeQuickDialItem[]>(
    () =>
      state.bookmarks
        .filter((bookmark) => bookmark.category === 'custom')
        .map((bookmark) => ({
          id: bookmark.id,
          title: bookmark.title,
          monogram: resolveMonogram(bookmark.title, bookmark.siteId),
          url: bookmark.url,
          signedIn: Boolean(bookmark.siteId && signedInSites.has(bookmark.siteId)),
        })),
    [signedInSites, state.bookmarks],
  );

  const handleCloseBrowser = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/more');
    }
  }, [router]);

  const handleMoreSheetClosed = useCallback(() => {
    const next = pendingMoreActionRef.current;
    pendingMoreActionRef.current = null;
    if (next === 'closeBrowser') {
      handleCloseBrowser();
    } else if (next) {
      setActiveSheet(next);
    }
  }, [handleCloseBrowser]);

  const handleSubmitUrl = useCallback(
    (raw: string) => {
      setFailedNavigationKey(null);
      agentBrowser.navigateTab(activeTab.id, raw);
    },
    [activeTab.id, agentBrowser],
  );

  const handleOpenBookmark = useCallback(
    (bookmark: BrowserBookmark) => {
      setFailedNavigationKey(null);
      agentBrowser.navigateTab(activeTab.id, bookmark.url, {
        title: bookmark.title,
        uaMode: bookmark.preferredUaMode ?? 'auto',
      });
    },
    [activeTab.id, agentBrowser],
  );

  const handleSelectQuickDial = useCallback(
    (item: BrowserChromeQuickDialItem) => {
      const bookmark = state.bookmarks.find((entry) => entry.id === item.id);
      if (bookmark) {
        handleOpenBookmark(bookmark);
        return;
      }
      setFailedNavigationKey(null);
      agentBrowser.navigateTab(activeTab.id, item.url, { title: item.title });
    },
    [activeTab.id, agentBrowser, handleOpenBookmark, state.bookmarks],
  );

  const handleOpenChannelUrl = useCallback(
    (url: string, title: string, desktop: boolean) => {
      setFailedNavigationKey(null);
      agentBrowser.openTab(url, {
        title,
        uaMode: desktop ? 'desktop' : 'auto',
        activate: true,
      });
    },
    [agentBrowser],
  );

  const handleBack = useCallback(() => {
    if (activeTab.canGoBack && !loadFailed && webViewRef.current) {
      webViewRef.current.goBack();
      return;
    }
    if (!isStartPage) {
      setFailedNavigationKey(null);
      agentBrowser.navigateTab(activeTab.id, BROWSER_START_PAGE_URL);
    }
  }, [activeTab.canGoBack, activeTab.id, agentBrowser, isStartPage, loadFailed]);

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      if (!navState.url || isBrowserStartPageUrl(navState.url)) return;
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

  const handleSelectUaMode = useCallback(
    (mode: UserAgentMode) => {
      setFailedNavigationKey(null);
      agentBrowser.setTabUaMode(activeTab.id, mode);
    },
    [activeTab.id, agentBrowser],
  );

  const handleToggleCurrentBookmark = useCallback(() => {
    if (currentBookmark) {
      agentBrowser.removeBookmark(currentBookmark.id);
      return;
    }
    if (!isStartPage && activeTab.url) {
      agentBrowser.addBookmark({
        title: activeTab.title || formatBrowserHostname(activeTab.url),
        url: activeTab.url,
        category: 'custom',
      });
    }
  }, [activeTab.title, activeTab.url, agentBrowser, currentBookmark, isStartPage]);

  const handleAddBookmark = useCallback(
    (title: string, url: string) => {
      agentBrowser.addBookmark({ title, url, category: 'custom' });
    },
    [agentBrowser],
  );

  const omniBar = useMemo(
    () => ({
      navigationKey,
      hostname: formatBrowserHostname(activeTab.url),
      rawUrl: activeTab.url,
      isSecure: activeTab.url.startsWith('https://'),
      isStartPage,
      isLoading: !isStartPage && activeTab.isLoading,
      isDesktopUa: !isStartPage && uaPolicy.effectiveKind === 'desktop',
      labels: {
        addressPlaceholder: t('browser.addressPlaceholder'),
        pageSettings: t('browser.pageSettings.title'),
        reload: t('browser.nav.reload'),
        stop: t('browser.nav.stop'),
        clear: t('browser.nav.clear'),
        cancel: t('common.cancel'),
      },
      onOpenPageSettings: () => setActiveSheet('pageSettings'),
      onSubmitUrl: handleSubmitUrl,
      onReload: () => {
        setFailedNavigationKey(null);
        webViewRef.current?.reload();
      },
      onStop: () => {
        webViewRef.current?.stopLoading();
        agentBrowser.updateTab(activeTab.id, { isLoading: false });
      },
    }),
    [
      activeTab.id,
      activeTab.isLoading,
      activeTab.url,
      agentBrowser,
      handleSubmitUrl,
      isStartPage,
      navigationKey,
      t,
      uaPolicy.effectiveKind,
    ],
  );

  const toolbar = useMemo(
    () => ({
      canGoBack: !isStartPage || activeTab.canGoBack,
      canGoForward: !isStartPage && !loadFailed && activeTab.canGoForward,
      tabCount: state.tabs.length,
      hasSignedInChannel: signedInSites.size > 0,
      labels: {
        back: t('browser.nav.back'),
        forward: t('browser.nav.forward'),
        channels: t('browser.channels.title'),
        tabs: t('browser.tabs.title', { count: state.tabs.length }),
        more: t('browser.more.title'),
      },
      onBack: handleBack,
      onForward: () => webViewRef.current?.goForward(),
      onOpenChannels: () => setActiveSheet('channels'),
      onOpenTabs: () => setActiveSheet('tabs'),
      onOpenMore: () => setActiveSheet('more'),
    }),
    [
      activeTab.canGoBack,
      activeTab.canGoForward,
      handleBack,
      isStartPage,
      loadFailed,
      signedInSites.size,
      state.tabs.length,
      t,
    ],
  );

  const takeoverBanner = useMemo(() => {
    if (!state.activeTakeover) return undefined;
    const takeover = state.activeTakeover;
    return {
      title: takeover.title,
      actionLabel: t('browser.takeover.resumeAction'),
      onPress: () => {
        agentBrowser.navigateTab(activeTab.id, takeover.url, {
          title: takeover.title,
          uaMode: takeover.reason === 'publish_confirmation' ? 'desktop' : 'auto',
        });
      },
    };
  }, [activeTab.id, agentBrowser, state.activeTakeover, t]);

  return (
    <>
      <SurfaceStatusBar />
      <BrowserChrome.Shell
        bottomClearance={dockClearance}
        loading={!isStartPage && activeTab.isLoading}
        loadingLabel={t('browser.loading')}
        omniBar={omniBar}
        takeoverBanner={takeoverBanner}
        toolbar={toolbar}
      >
        {isStartPage ? (
          <BrowserChrome.StartPage
            bookmarksTitle={t('browser.bookmarks.customSection')}
            closeLabel={t('browser.more.closeBrowser')}
            onCloseBrowser={handleCloseBrowser}
            onSelectItem={handleSelectQuickDial}
            quickDialItems={quickDialItems}
            quickDialTitle={t('browser.startPage.quickDial')}
            savedBookmarks={savedBookmarkItems}
            title={t('browser.startPage.title')}
          />
        ) : loadFailed ? (
          <StateRegion placement="page" spacing="panel">
            <ContentState.Error
              title={t('browser.loadErrorTitle')}
              description={t('browser.loadErrorDescription')}
              primaryAction={{
                children: t('common.retry'),
                onPress: () => {
                  setFailedNavigationKey(null);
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
            onError={() => {
              setFailedNavigationKey(navigationKey);
              agentBrowser.updateTab(activeTab.id, { isLoading: false });
            }}
            onLoadEnd={() => agentBrowser.updateTab(activeTab.id, { isLoading: false })}
            onLoadStart={() => agentBrowser.updateTab(activeTab.id, { isLoading: true })}
            onNavigationStateChange={handleNavigationStateChange}
            originWhitelist={ORIGIN_WHITELIST}
            sharedCookiesEnabled
            source={webViewSource}
            thirdPartyCookiesEnabled
            userAgent={uaPolicy.userAgent}
          />
        )}
      </BrowserChrome.Shell>

      <BrowserPageSettingsSheet
        activeChannel={activeChannel}
        currentUrl={activeTab.url}
        isBookmarked={Boolean(currentBookmark)}
        isStartPage={isStartPage}
        onClearChannel={agentBrowser.clearChannelSession}
        onClose={() => setActiveSheet(null)}
        onMarkSignedIn={agentBrowser.markChannelSignedIn}
        onSelectUaMode={handleSelectUaMode}
        onToggleBookmark={handleToggleCurrentBookmark}
        open={activeSheet === 'pageSettings'}
        uaMode={activeTab.uaMode}
      />

      <BrowserTabsSheet
        activeTabId={activeTab.id}
        channels={state.channels}
        onClose={() => setActiveSheet(null)}
        onCloseTab={agentBrowser.closeTab}
        onNewTab={() => agentBrowser.openTab(BROWSER_START_PAGE_URL)}
        onSelectTab={agentBrowser.selectTab}
        open={activeSheet === 'tabs'}
        platform={platform}
        tabs={state.tabs}
      />

      <BrowserBookmarksSheet
        bookmarks={state.bookmarks}
        currentTitle={activeTab.title}
        currentUrl={isStartPage ? '' : activeTab.url}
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

      <BrowserMoreSheet
        isStartPage={isStartPage}
        onClose={() => setActiveSheet(null)}
        onClosed={handleMoreSheetClosed}
        onCloseBrowser={() => {
          pendingMoreActionRef.current = 'closeBrowser';
        }}
        onOpenBookmarks={() => {
          pendingMoreActionRef.current = 'bookmarks';
        }}
        onOpenChannels={() => {
          pendingMoreActionRef.current = 'channels';
        }}
        onOpenStartPage={() => {
          setFailedNavigationKey(null);
          agentBrowser.navigateTab(activeTab.id, BROWSER_START_PAGE_URL);
        }}
        open={activeSheet === 'more'}
      />
    </>
  );
}
