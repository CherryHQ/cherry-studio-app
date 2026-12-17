import type {
  AgentBrowserHandoffReason,
  BrowserActionErrorCode,
  BrowserBookmark,
  BrowserTab,
  ChannelSessionStatus,
  GeneralPageExtractionResult,
  SiteId,
  SocialDraftPayload,
  SocialDraftPreparationResult,
  SocialPost,
  SocialReadPostInput,
  SocialSearchInput,
  SocialSearchResult,
  SocialTrendingInput,
  SocialTrendingResult,
  UserAgentMode,
} from '@cherrystudio/agent-browser';

export type AgentBrowserTakeoverRequest = {
  id: string;
  reason: AgentBrowserHandoffReason;
  siteId?: SiteId;
  url: string;
  title: string;
  message: string;
  minimized?: boolean;
  /** Drafts run once, only in the visible editor for this takeover. */
  draftFillScript?: string;
  draftFillWaitMs?: number;
  createdAt: number;
};

export type AgentBrowserBridgeCommand = {
  requestId: string;
  kind: 'eval' | 'clear_storage';
  url: string;
  script: string;
  siteId?: SiteId;
  userAgentMode: UserAgentMode;
  waitAfterLoadMs: number;
};

export type AgentBrowserStateSnapshot = {
  bridgeReady: boolean;
  tabs: readonly BrowserTab[];
  activeTabId: string;
  bookmarks: readonly BrowserBookmark[];
  channels: readonly ChannelSessionStatus[];
  activeTakeover: AgentBrowserTakeoverRequest | null;
  pendingCommand: AgentBrowserBridgeCommand | null;
};

export type OpenForLoginInput = {
  site?: SiteId;
  url?: string;
  reason?: AgentBrowserHandoffReason;
  title?: string;
  message?: string;
};

export interface AgentBrowserModule {
  getSnapshot(): AgentBrowserStateSnapshot;
  subscribe(listener: () => void): () => void;
  isBridgeReady(): boolean;
  isNavigationAllowed(
    url: string,
    siteId?: SiteId,
    handoffReason?: AgentBrowserHandoffReason,
  ): boolean;
  registerBridge(ownerId: string): () => void;
  resolveBridgeMessage(rawMessage: string): void;
  failPendingCommand(requestId: string, code: BrowserActionErrorCode, message: string): void;
  openTab(
    url: string,
    options?: { uaMode?: UserAgentMode; title?: string; activate?: boolean },
  ): BrowserTab;
  selectTab(tabId: string): void;
  closeTab(tabId: string): void;
  navigateTab(
    tabId: string,
    url: string,
    options?: { title?: string; uaMode?: UserAgentMode },
  ): void;
  updateTab(
    tabId: string,
    patch: Partial<
      Pick<BrowserTab, 'url' | 'title' | 'uaMode' | 'canGoBack' | 'canGoForward' | 'isLoading'>
    >,
  ): void;
  setTabUaMode(tabId: string, mode: UserAgentMode): void;
  addBookmark(bookmark: Omit<BrowserBookmark, 'id'>): BrowserBookmark;
  removeBookmark(id: string): void;
  clearChannelSession(siteId: SiteId, signal?: AbortSignal): Promise<'cleared' | 'partial'>;
  markChannelSignedIn(siteId: SiteId, accountLabel?: string): void;
  requestTakeover(
    request: Omit<AgentBrowserTakeoverRequest, 'id' | 'createdAt'>,
  ): AgentBrowserTakeoverRequest;
  resolveTakeover(takeoverId: string, outcome: 'completed' | 'cancelled'): void;
  setTakeoverMinimized(takeoverId: string, minimized: boolean): void;
  matchSocialUrl(url: string): SiteId | undefined;
  searchSocial(
    site: SiteId,
    input: SocialSearchInput,
    signal?: AbortSignal,
  ): Promise<SocialSearchResult>;
  readSocialPost(
    input: SocialReadPostInput & { site?: SiteId },
    signal?: AbortSignal,
  ): Promise<SocialPost>;
  getSocialTrending(
    site: SiteId,
    input?: SocialTrendingInput,
    signal?: AbortSignal,
  ): Promise<SocialTrendingResult>;
  prepareSocialPublish(
    payload: SocialDraftPayload,
    signal?: AbortSignal,
  ): Promise<SocialDraftPreparationResult>;
  openForLogin(input: OpenForLoginInput): AgentBrowserTakeoverRequest;
  extractReadablePage(
    url: string,
    options?: { userAgentMode?: UserAgentMode; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<GeneralPageExtractionResult>;
}
