/**
 * Core contracts for the decoupled Agent Browser & Social Site Adapter Engine.
 * Pure TypeScript — zero React, React Native, or Expo imports.
 */

export const P0_SITE_IDS = ['xiaohongshu', 'zhihu', 'bilibili', 'weibo', 'jike', 'x'] as const;
export const P1_SITE_IDS = ['wechat-mp', 'reddit', 'v2ex', 'douban', 'youtube'] as const;
export const SUPPORTED_SITE_IDS = [...P0_SITE_IDS, ...P1_SITE_IDS] as const;

export type P0SiteId = (typeof P0_SITE_IDS)[number];
export type P1SiteId = (typeof P1_SITE_IDS)[number];
export type SiteId = (typeof SUPPORTED_SITE_IDS)[number];

/** Risk-controlled sites that always enforce strict single-slot serial + jitter throttling. */
export const RISK_CONTROLLED_SITE_IDS = ['xiaohongshu', 'weibo', 'douyin'] as const;
export type RiskControlledSiteId = (typeof RISK_CONTROLLED_SITE_IDS)[number];
export type ThrottleSiteKey = SiteId | RiskControlledSiteId | (string & {});

export type SiteTier = 'p0' | 'p1';
export type SiteCommand = 'search' | 'read_post' | 'trending' | 'prepare_publish';

export type UserAgentMode = 'auto' | 'desktop' | 'mobile';
export type EffectiveUserAgentKind = 'desktop' | 'mobile';
export type BrowserPlatform = 'ios' | 'android' | 'web';

export type BrowserActionErrorCode =
  | 'login_required'
  | 'captcha_required'
  | 'risk_control_blocked'
  | 'rate_limited'
  | 'adapter_unavailable'
  | 'command_unsupported'
  | 'page_timeout'
  | 'navigation_blocked'
  | 'bridge_unavailable'
  | 'script_error'
  | 'publish_gate_violation';

export type AgentBrowserHandoffReason =
  | 'login_required'
  | 'captcha_required'
  | 'risk_control_blocked'
  | 'publish_confirmation';

export type BrowserHandoffDescriptor = {
  takeoverId?: string;
  reason: AgentBrowserHandoffReason;
  siteId?: SiteId;
  url: string;
  title?: string;
  message: string;
  requiresUserTakeover: true;
};

export class BrowserActionError extends Error {
  readonly code: BrowserActionErrorCode;
  readonly siteId?: SiteId;
  readonly url?: string;
  readonly requiresUserTakeover: boolean;

  constructor(
    code: BrowserActionErrorCode,
    message: string,
    options?: { siteId?: SiteId; url?: string; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'BrowserActionError';
    this.code = code;
    this.siteId = options?.siteId;
    this.url = options?.url;
    this.requiresUserTakeover = isTakeoverErrorCode(code);
  }
}

export function isBrowserActionError(error: unknown): error is BrowserActionError {
  return error instanceof BrowserActionError;
}

export function isTakeoverErrorCode(
  code: BrowserActionErrorCode,
): code is 'login_required' | 'captcha_required' | 'risk_control_blocked' {
  return (
    code === 'login_required' || code === 'captcha_required' || code === 'risk_control_blocked'
  );
}

export function toHandoffDescriptor(error: BrowserActionError): BrowserHandoffDescriptor | null {
  if (!isTakeoverErrorCode(error.code) || !error.url) return null;
  return {
    reason: error.code,
    ...(error.siteId ? { siteId: error.siteId } : {}),
    url: error.url,
    message: error.message,
    requiresUserTakeover: true,
  };
}

export type SocialAuthor = {
  name: string;
  handle?: string;
  profileUrl?: string;
};

export type SocialMetrics = {
  likes?: number;
  comments?: number;
  shares?: number;
  views?: number;
  collects?: number;
};

export type SocialComment = {
  id: string;
  author: string;
  content: string;
  likes?: number;
  publishedAt?: string;
};

export type SocialPost = {
  site: SiteId;
  id: string;
  url: string;
  title: string;
  content: string;
  author?: SocialAuthor;
  publishedAt?: string;
  tags: string[];
  mediaUrls: string[];
  metrics?: SocialMetrics;
  comments: SocialComment[];
  transcript?: string;
  extractedAt: string;
};

export type SocialFeedItem = {
  site: SiteId;
  id: string;
  url: string;
  title: string;
  snippet: string;
  author?: string;
  publishedAt?: string;
  metrics?: SocialMetrics;
  tags?: string[];
};

export type SocialSearchResult = {
  site: SiteId;
  query: string;
  url: string;
  items: SocialFeedItem[];
  extractedAt: string;
};

export type SocialTrendingItem = {
  site: SiteId;
  rank: number;
  title: string;
  url: string;
  heat?: string;
  snippet?: string;
};

export type SocialTrendingResult = {
  site: SiteId;
  url: string;
  items: SocialTrendingItem[];
  extractedAt: string;
};

export type SocialDraftPayload = {
  site: SiteId;
  title?: string;
  body: string;
  tags?: string[];
  mediaUris?: string[];
  targetUrl?: string;
};

export const PUBLISH_CONFIRMATION_STATUS = 'awaiting_user_publish_confirmation' as const;

export const DRAFT_WARNING_CODES = [
  'title_missing',
  'body_missing',
  'tags_missing',
  'attach_media',
  'fill_failed',
] as const;
export type DraftWarningCode = (typeof DRAFT_WARNING_CODES)[number];

export type SocialDraftPreparationResult = {
  status: typeof PUBLISH_CONFIRMATION_STATUS;
  takeoverId?: string;
  site: SiteId;
  handoffUrl: string;
  editorTitle: string;
  filledFields: readonly string[];
  draftSaved: boolean;
  /** Hard invariant: automated adapters MUST NEVER click public Publish/Send. */
  autoPublished: false;
  requiresUserConfirmation: true;
  warnings: readonly DraftWarningCode[];
  notes?: string;
};

export type SocialSearchInput = {
  query: string;
  limit?: number;
};

export type SocialReadPostInput = {
  url: string;
  includeComments?: boolean;
  maxComments?: number;
};

export type SocialTrendingInput = {
  limit?: number;
  category?: string;
};

export type SiteCommandInputMap = {
  search: SocialSearchInput;
  read_post: SocialReadPostInput;
  trending: SocialTrendingInput;
  prepare_publish: SocialDraftPayload;
};

export type SiteCommandOutputMap = {
  search: SocialSearchResult;
  read_post: SocialPost;
  trending: SocialTrendingResult;
  prepare_publish: SocialDraftPreparationResult;
};

export type SiteScriptPlan = {
  site: SiteId;
  command: SiteCommand;
  targetUrl: string;
  /** In-page JS body returning structured JSON data or a typed gate envelope. */
  script: string;
  userAgentMode?: UserAgentMode;
  waitAfterLoadMs?: number;
  timeoutMs?: number;
  /** These plans must only execute in a user-visible takeover surface. */
  requiresVisibleSurface?: boolean;
};

export type BrowserPageEvalRequest = {
  url: string;
  script: string;
  siteId?: SiteId;
  userAgentMode?: UserAgentMode;
  waitAfterLoadMs?: number;
  timeoutMs?: number;
  visible?: boolean;
};

export type BrowserPageEvalResult<TData = unknown> = {
  ok: true;
  finalUrl: string;
  title: string;
  data: TData;
};

export type GeneralPageExtractionResult = {
  url: string;
  finalUrl: string;
  title: string;
  content: string;
  truncated?: boolean;
};

/**
 * Host WebView bridge abstraction implemented by the React Native / Expo app layer.
 */
export interface BrowserPageBridge {
  isReady(): boolean;
  executeInPage<TData = unknown>(
    request: BrowserPageEvalRequest,
    signal?: AbortSignal,
  ): Promise<BrowserPageEvalResult<TData>>;
  extractReadablePage(
    url: string,
    options?: { userAgentMode?: UserAgentMode; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<GeneralPageExtractionResult>;
  clearDomainSession(domain: string, signal?: AbortSignal): Promise<void>;
}

export interface SiteAdapter {
  readonly site: SiteId;
  readonly name: string;
  readonly tier: SiteTier;
  readonly domains: readonly string[];
  readonly loginUrl: string;
  readonly creatorPortalUrl?: string;
  readonly draftEditorUrls?: readonly string[];
  readonly supportedCommands: readonly SiteCommand[];
  readonly supportsDraftPublish: boolean;
  matchUrl(url: string): boolean;
  buildCommand<TCommand extends SiteCommand>(
    command: TCommand,
    input: SiteCommandInputMap[TCommand],
  ): SiteScriptPlan;
  normalizeResult<TCommand extends SiteCommand>(
    command: TCommand,
    raw: unknown,
    finalUrl: string,
    input: SiteCommandInputMap[TCommand],
  ): SiteCommandOutputMap[TCommand];
}

export type BrowserTab = {
  id: string;
  /** Stable while browsing. Explicit navigation and tab restoration set a new WebView source. */
  sourceUri: string;
  /** Monotonic counter incremented on explicit commanded navigations to support reloading the same URI. */
  navigationSequence: number;
  /** Observed current URL reported by WebView navigation events (displayed in the address bar). */
  url: string;
  title: string;
  uaMode: UserAgentMode;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  siteId?: SiteId;
  updatedAt: number;
};

export type BrowserBookmarkCategory = 'creator' | 'social' | 'custom';

export type BrowserBookmark = {
  id: string;
  title: string;
  url: string;
  category: BrowserBookmarkCategory;
  siteId?: SiteId;
  preferredUaMode?: UserAgentMode;
};

export type ChannelSessionStatus = {
  siteId: SiteId;
  name: string;
  domain: string;
  loginUrl: string;
  creatorPortalUrl?: string;
  tier: SiteTier;
  supportsDraftPublish: boolean;
  state: 'unknown' | 'signed_in' | 'login_required' | 'captcha_required';
  accountLabel?: string;
  lastCheckedAt?: number;
};
