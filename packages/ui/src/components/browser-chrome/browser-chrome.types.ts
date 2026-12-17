import type { ReactNode } from 'react';

export type BrowserChromeQuickDialItem = {
  id: string;
  title: string;
  monogram: string;
  url: string;
  signedIn?: boolean;
};

export type BrowserChromeTabCard = {
  id: string;
  title: string;
  hostname: string;
  monogram: string;
  isStartPage: boolean;
  isActive: boolean;
  isDesktopUa: boolean;
  isSignedIn: boolean;
};

export type BrowserChromeTakeoverBanner = {
  title: string;
  actionLabel: string;
  onPress: () => void;
};

export type BrowserChromeOmniBarProps = {
  /** Stable tab + navigation identity; changing it resets any open inline edit draft. */
  navigationKey?: string;
  hostname: string;
  rawUrl: string;
  isSecure: boolean;
  isStartPage: boolean;
  isLoading: boolean;
  isDesktopUa: boolean;
  labels: {
    addressPlaceholder: string;
    pageSettings: string;
    reload: string;
    stop: string;
    clear: string;
    cancel: string;
  };
  onOpenPageSettings: () => void;
  onSubmitUrl: (value: string) => void;
  onReload: () => void;
  onStop?: () => void;
};

export type BrowserChromeToolbarProps = {
  canGoBack: boolean;
  canGoForward: boolean;
  tabCount: number;
  hasSignedInChannel: boolean;
  labels: {
    back: string;
    forward: string;
    channels: string;
    tabs: string;
    more: string;
  };
  onBack: () => void;
  onForward: () => void;
  onOpenChannels: () => void;
  onOpenTabs: () => void;
  onOpenMore: () => void;
};

export type BrowserChromeShellProps = {
  loading: boolean;
  loadingLabel: string;
  bottomClearance?: number;
  takeoverBanner?: BrowserChromeTakeoverBanner;
  omniBar: BrowserChromeOmniBarProps;
  toolbar: BrowserChromeToolbarProps;
  children: ReactNode;
};

export type BrowserChromeStartPageProps = {
  title: string;
  quickDialTitle: string;
  bookmarksTitle: string;
  closeLabel: string;
  quickDialItems: readonly BrowserChromeQuickDialItem[];
  savedBookmarks: readonly BrowserChromeQuickDialItem[];
  onSelectItem: (item: BrowserChromeQuickDialItem) => void;
  onCloseBrowser: () => void;
};

export type BrowserChromeTabGridProps = {
  tabs: readonly BrowserChromeTabCard[];
  labels: {
    startPage: string;
    desktop: string;
    signedIn: string;
    closeTab: string;
  };
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
};
