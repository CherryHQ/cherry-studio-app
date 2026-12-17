export { bilibiliAdapter } from './adapters/bilibili';
export { jikeAdapter } from './adapters/jike';
export {
  doubanAdapter,
  P1_SITE_ADAPTERS,
  redditAdapter,
  v2exAdapter,
  wechatMpAdapter,
  youtubeAdapter,
} from './adapters/p1Adapters';
export {
  createDefaultSiteAdapterRegistry,
  createDefaultSiteAdapters,
  SiteAdapterEngine,
  SiteAdapterRegistry,
  type SiteAdapterEngineOptions,
} from './adapters/registry';
export {
  buildDraftFillScript,
  createSiteAdapter,
  IN_PAGE_ADAPTER_HELPERS,
} from './adapters/shared';
export { weiboAdapter } from './adapters/weibo';
export { xAdapter } from './adapters/x';
export { xiaohongshuAdapter } from './adapters/xiaohongshu';
export { zhihuAdapter } from './adapters/zhihu';
export {
  createInitialChannelStatuses,
  DEFAULT_BROWSER_BOOKMARKS,
  DEFAULT_BROWSER_HOME_URL,
  SOCIAL_CHANNEL_DEFINITIONS,
  type SocialChannelDefinition,
} from './bookmarks';
export {
  BRIDGE_MESSAGE_CHANNEL,
  buildDomainStorageClearScript,
  buildDraftReplayScript,
  buildEvalWrapperScript,
  buildGeneralPageExtractScript,
  parseBridgeMessage,
  type BridgeEvalResponseMessage,
  type BridgeInboundMessage,
  type BridgeStorageClearedMessage,
} from './bridgeProtocol';
export {
  assertDraftOnlyScript,
  assertPublishGateCompliance,
  validateSocialPost,
  validateSocialSearchResult,
  validateSocialTrendingResult,
} from './publishGate';
export {
  getSiteThrottlePolicy,
  isRiskControlledSite,
  PerSiteSerialQueue,
  SITE_THROTTLE_POLICIES,
  type SerialQueueOptions,
  type SiteQueueSnapshot,
  type SiteThrottlePolicy,
} from './serialQueue';
export {
  BrowserActionError,
  isBrowserActionError,
  isTakeoverErrorCode,
  P0_SITE_IDS,
  P1_SITE_IDS,
  PUBLISH_CONFIRMATION_STATUS,
  RISK_CONTROLLED_SITE_IDS,
  SUPPORTED_SITE_IDS,
  toHandoffDescriptor,
  type AgentBrowserHandoffReason,
  type BrowserActionErrorCode,
  type BrowserBookmark,
  type BrowserBookmarkCategory,
  type BrowserHandoffDescriptor,
  type BrowserPageBridge,
  type BrowserPageEvalRequest,
  type BrowserPageEvalResult,
  type BrowserPlatform,
  type BrowserTab,
  type ChannelSessionStatus,
  type EffectiveUserAgentKind,
  type GeneralPageExtractionResult,
  type P0SiteId,
  type P1SiteId,
  type RiskControlledSiteId,
  type SiteAdapter,
  type SiteCommand,
  type SiteCommandInputMap,
  type SiteCommandOutputMap,
  type SiteId,
  type SiteScriptPlan,
  type SiteTier,
  type SocialAuthor,
  type SocialComment,
  type SocialDraftPayload,
  type SocialDraftPreparationResult,
  type SocialFeedItem,
  type SocialMetrics,
  type SocialPost,
  type SocialReadPostInput,
  type SocialSearchInput,
  type SocialSearchResult,
  type SocialTrendingInput,
  type SocialTrendingItem,
  type SocialTrendingResult,
  type ThrottleSiteKey,
  type UserAgentMode,
} from './types';
export {
  DESKTOP_USER_AGENTS,
  DOMAIN_UA_POLICY_RULES,
  extractHostname,
  hostMatchesPattern,
  matchDomainUaRule,
  MOBILE_USER_AGENTS,
  resolveUserAgentPolicy,
  type DomainUaRule,
  type ResolvedUserAgentPolicy,
} from './uaPolicy';
export {
  formatSocialPostAsDocument,
  routeWebFetch,
  shouldEscalateTier1Outcome,
  type RoutedWebDocument,
  type RoutedWebFailure,
  type RoutedWebFetchResult,
  type Tier1FetchOutcome,
  type WebLookupAdapterEngine,
  type WebLookupRouterDeps,
  type WebLookupTier,
} from './webLookupRouter';
