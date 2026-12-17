import {
  BrowserActionError,
  type BrowserActionErrorCode,
  type BrowserBookmark,
  type BrowserPageBridge,
  type BrowserPageEvalRequest,
  type BrowserPageEvalResult,
  type BrowserTab,
  buildDomainStorageClearScript,
  buildDraftReplayScript,
  buildEvalWrapperScript,
  buildGeneralPageExtractScript,
  type ChannelSessionStatus,
  createDefaultSiteAdapterRegistry,
  createInitialChannelStatuses,
  DEFAULT_BROWSER_BOOKMARKS,
  DEFAULT_BROWSER_HOME_URL,
  type GeneralPageExtractionResult,
  isBrowserActionError,
  parseBridgeMessage,
  PerSiteSerialQueue,
  type SerialQueueOptions,
  SiteAdapterEngine,
  type SiteId,
  SOCIAL_CHANNEL_DEFINITIONS,
  type SocialDraftPayload,
  type SocialDraftPreparationResult,
  type SocialPost,
  type SocialReadPostInput,
  type SocialSearchInput,
  type SocialSearchResult,
  type SocialTrendingInput,
  type SocialTrendingResult,
  type UserAgentMode,
} from '@cherrystudio/agent-browser';

import type {
  AgentBrowserBridgeCommand,
  AgentBrowserModule,
  AgentBrowserStateSnapshot,
  AgentBrowserTakeoverRequest,
  OpenForLoginInput,
} from '@/shared/contracts/agentBrowser';
import { loggerService } from '@/shared/core/logger/LoggerService';

const logger = loggerService.withContext('AgentBrowserRuntime');

const DEFAULT_EVAL_TIMEOUT_MS = 25_000;
const MAX_TABS = 12;

type PendingEvalEntry = {
  command: AgentBrowserBridgeCommand;
  timeoutMs: number;
  resolve: (value: BrowserPageEvalResult<unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanupAbort?: () => void;
};

export type AgentBrowserRuntimeOptions = {
  queueOptions?: SerialQueueOptions;
  /** Optional hook invoked when clearing a domain's session (e.g., native cookie flush). */
  onClearNativeCookies?: (domain: string) => Promise<void>;
  /** Optional override for tests that provide a mock BrowserPageBridge directly. */
  bridgeOverride?: BrowserPageBridge;
};

function normalizeBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_BROWSER_HOME_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
}

/**
 * Backend runtime owning the persistent-login Agent Browser state, mounted WebView bridge RPC
 * queue, SiteAdapterEngine execution, and mandatory user takeover overlay requests.
 */
export class AgentBrowserRuntime implements AgentBrowserModule {
  private readonly listeners = new Set<() => void>();
  private readonly bridgeOwners = new Set<string>();
  private readonly pendingQueue: PendingEvalEntry[] = [];
  private activePending: PendingEvalEntry | null = null;
  private readonly registry = createDefaultSiteAdapterRegistry();
  private readonly engine: SiteAdapterEngine;
  private readonly bridge: BrowserPageBridge;
  private readonly onClearNativeCookies?: (domain: string) => Promise<void>;
  private sequence = 0;

  private tabs: BrowserTab[];
  private activeTabId: string;
  private bookmarks: BrowserBookmark[];
  private channels: ChannelSessionStatus[];
  private activeTakeover: AgentBrowserTakeoverRequest | null = null;
  private snapshot: AgentBrowserStateSnapshot;

  constructor(options?: AgentBrowserRuntimeOptions) {
    this.onClearNativeCookies = options?.onClearNativeCookies;
    const initialTab: BrowserTab = {
      id: 'tab-1',
      sourceUri: DEFAULT_BROWSER_HOME_URL,
      navigationSequence: 1,
      url: DEFAULT_BROWSER_HOME_URL,
      title: 'Xiaohongshu',
      uaMode: 'auto',
      canGoBack: false,
      canGoForward: false,
      isLoading: false,
      siteId: 'xiaohongshu',
      updatedAt: Date.now(),
    };
    this.tabs = [initialTab];
    this.activeTabId = initialTab.id;
    this.bookmarks = [...DEFAULT_BROWSER_BOOKMARKS];
    this.channels = createInitialChannelStatuses();

    this.bridge = options?.bridgeOverride ?? {
      isReady: () => this.bridgeOwners.size > 0,
      executeInPage: <TData = unknown>(request: BrowserPageEvalRequest, signal?: AbortSignal) =>
        this.enqueueBridgeEval<TData>(request, signal),
      extractReadablePage: (url, opts, signal) => this.extractReadablePage(url, opts, signal),
      clearDomainSession: (domain, signal) => this.clearDomainStorage(domain, signal),
    };

    this.engine = new SiteAdapterEngine(this.bridge, {
      registry: this.registry,
      queue: new PerSiteSerialQueue(options?.queueOptions),
    });

    this.snapshot = this.buildSnapshot();
  }

  getSnapshot = (): AgentBrowserStateSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  isBridgeReady = (): boolean => this.bridge.isReady();

  registerBridge = (ownerId: string): (() => void) => {
    this.bridgeOwners.add(ownerId);
    this.publish();
    return () => {
      this.bridgeOwners.delete(ownerId);
      if (this.bridgeOwners.size === 0 && this.activePending) {
        this.settleActiveError(
          'bridge_unavailable',
          'Agent Browser WebView unmounted before the operation completed.',
        );
      } else {
        this.publish();
      }
    };
  };

  resolveBridgeMessage = (rawMessage: string): void => {
    const parsed = parseBridgeMessage(rawMessage);
    if (!parsed) return;
    if (!this.activePending || this.activePending.command.requestId !== parsed.requestId) return;

    const entry = this.activePending;
    if (parsed.type === 'storage_cleared') {
      this.completeActiveEntry(entry, {
        ok: true,
        finalUrl: parsed.origin,
        title: '',
        data: { cleared: parsed.ok },
      });
      return;
    }

    if (parsed.ok) {
      if (entry.command.siteId) {
        this.updateChannelState(entry.command.siteId, 'signed_in');
      }
      this.completeActiveEntry(entry, {
        ok: true,
        finalUrl: parsed.finalUrl || entry.command.url,
        title: parsed.title,
        data: parsed.data,
      });
      return;
    }

    const code: BrowserActionErrorCode = parsed.errorCode ?? 'script_error';
    const message = parsed.errorMessage || `Browser script failed (${code}).`;
    if (entry.command.siteId) {
      if (code === 'login_required')
        this.updateChannelState(entry.command.siteId, 'login_required');
      else if (code === 'captcha_required' || code === 'risk_control_blocked') {
        this.updateChannelState(entry.command.siteId, 'captcha_required');
      }
    }
    this.settleActiveError(code, message, parsed.finalUrl || entry.command.url);
  };

  failPendingCommand = (requestId: string, code: BrowserActionErrorCode, message: string): void => {
    if (!this.activePending || this.activePending.command.requestId !== requestId) return;
    this.settleActiveError(code, message, this.activePending.command.url);
  };

  openTab = (
    rawUrl: string,
    options?: { uaMode?: UserAgentMode; title?: string; activate?: boolean },
  ): BrowserTab => {
    const url = normalizeBrowserUrl(rawUrl);
    const siteId = this.matchSocialUrl(url);
    const id = `tab-${++this.sequence + 1}`;
    const tab: BrowserTab = {
      id,
      sourceUri: url,
      navigationSequence: 1,
      url,
      title: options?.title?.trim() || url,
      uaMode: options?.uaMode ?? 'auto',
      canGoBack: false,
      canGoForward: false,
      isLoading: true,
      ...(siteId ? { siteId } : {}),
      updatedAt: Date.now(),
    };
    const trimmedTabs = this.tabs.length >= MAX_TABS ? this.tabs.slice(1) : this.tabs;
    this.tabs = [...trimmedTabs, tab];
    if (options?.activate !== false) {
      this.activeTabId = tab.id;
    }
    this.publish();
    return tab;
  };

  selectTab = (tabId: string): void => {
    if (!this.tabs.some((tab) => tab.id === tabId) || this.activeTabId === tabId) return;
    this.activeTabId = tabId;
    this.publish();
  };

  closeTab = (tabId: string): void => {
    if (this.tabs.length <= 1) {
      this.navigateTab(tabId, DEFAULT_BROWSER_HOME_URL, {
        title: 'Xiaohongshu',
        uaMode: 'auto',
      });
      this.updateTab(tabId, { isLoading: false });
      return;
    }
    const index = this.tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return;
    const nextTabs = this.tabs.filter((tab) => tab.id !== tabId);
    this.tabs = nextTabs;
    if (this.activeTabId === tabId) {
      const fallback = nextTabs[Math.max(0, index - 1)] ?? nextTabs[0];
      if (fallback) this.activeTabId = fallback.id;
    }
    this.publish();
  };

  navigateTab = (
    tabId: string,
    rawUrl: string,
    options?: { title?: string; uaMode?: UserAgentMode },
  ): void => {
    const nextUrl = normalizeBrowserUrl(rawUrl);
    const siteId = this.matchSocialUrl(nextUrl);
    let changed = false;
    this.tabs = this.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      changed = true;
      return {
        ...tab,
        sourceUri: nextUrl,
        navigationSequence: tab.navigationSequence + 1,
        url: nextUrl,
        ...(options?.title !== undefined ? { title: options.title } : {}),
        ...(options?.uaMode !== undefined ? { uaMode: options.uaMode } : {}),
        isLoading: true,
        ...(siteId ? { siteId } : { siteId: undefined }),
        updatedAt: Date.now(),
      };
    });
    if (changed) this.publish();
  };

  updateTab = (
    tabId: string,
    patch: Partial<
      Pick<BrowserTab, 'url' | 'title' | 'uaMode' | 'canGoBack' | 'canGoForward' | 'isLoading'>
    >,
  ): void => {
    let changed = false;
    this.tabs = this.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      changed = true;
      const nextUrl = patch.url ? normalizeBrowserUrl(patch.url) : tab.url;
      const siteId = this.matchSocialUrl(nextUrl);
      return {
        ...tab,
        ...patch,
        url: nextUrl,
        ...(siteId ? { siteId } : { siteId: undefined }),
        updatedAt: Date.now(),
      };
    });
    if (changed) this.publish();
  };

  setTabUaMode = (tabId: string, mode: UserAgentMode): void => {
    let changed = false;
    this.tabs = this.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      changed = true;
      return {
        ...tab,
        sourceUri: tab.url,
        uaMode: mode,
        updatedAt: Date.now(),
      };
    });
    if (changed) this.publish();
  };

  addBookmark = (bookmark: Omit<BrowserBookmark, 'id'>): BrowserBookmark => {
    const url = normalizeBrowserUrl(bookmark.url);
    const existing = this.bookmarks.find((item) => item.url === url);
    if (existing) return existing;
    const created: BrowserBookmark = {
      ...bookmark,
      id: `bm-${++this.sequence}`,
      url,
      siteId: bookmark.siteId ?? this.matchSocialUrl(url),
    };
    this.bookmarks = [created, ...this.bookmarks];
    this.publish();
    return created;
  };

  removeBookmark = (id: string): void => {
    const next = this.bookmarks.filter((item) => item.id !== id);
    if (next.length === this.bookmarks.length) return;
    this.bookmarks = next;
    this.publish();
  };

  clearChannelSession = async (siteId: SiteId, signal?: AbortSignal): Promise<void> => {
    const channel = SOCIAL_CHANNEL_DEFINITIONS.find((item) => item.siteId === siteId);
    if (!channel) {
      throw new BrowserActionError('adapter_unavailable', `Unknown social channel: ${siteId}`, {
        siteId,
      });
    }
    if (this.bridge.isReady()) {
      try {
        await this.bridge.clearDomainSession(channel.domain, signal);
      } catch (error) {
        logger.warn('In-page storage clear failed; continuing with channel reset', {
          siteId,
          error,
        });
      }
    }
    if (this.onClearNativeCookies) {
      await this.onClearNativeCookies(channel.domain);
    }
    this.updateChannelState(siteId, 'login_required', null);
  };

  markChannelSignedIn = (siteId: SiteId, accountLabel?: string): void => {
    this.updateChannelState(siteId, 'signed_in', accountLabel);
  };

  requestTakeover = (
    request: Omit<AgentBrowserTakeoverRequest, 'id' | 'createdAt'>,
  ): AgentBrowserTakeoverRequest => {
    const url = normalizeBrowserUrl(request.url);
    const siteId = request.siteId ?? this.matchSocialUrl(url);
    const takeover: AgentBrowserTakeoverRequest = {
      ...request,
      id: `takeover-${++this.sequence}`,
      url,
      ...(siteId ? { siteId } : {}),
      createdAt: Date.now(),
    };
    this.activeTakeover = takeover;
    this.publish();
    return takeover;
  };

  resolveTakeover = (takeoverId: string, outcome: 'completed' | 'cancelled'): void => {
    if (!this.activeTakeover || this.activeTakeover.id !== takeoverId) return;
    const finished = this.activeTakeover;
    if (
      outcome === 'completed' &&
      finished.siteId &&
      (finished.reason === 'login_required' || finished.reason === 'captcha_required')
    ) {
      this.updateChannelState(finished.siteId, 'signed_in');
    }
    this.activeTakeover = null;
    this.publish();
  };

  matchSocialUrl = (url: string): SiteId | undefined => this.engine.matchUrl(url)?.site;

  searchSocial = async (
    site: SiteId,
    input: SocialSearchInput,
    signal?: AbortSignal,
  ): Promise<SocialSearchResult> => {
    try {
      return await this.engine.run(site, 'search', input, signal);
    } catch (error) {
      this.maybeTriggerTakeoverOnError(error, site);
      throw error;
    }
  };

  readSocialPost = async (
    input: SocialReadPostInput & { site?: SiteId },
    signal?: AbortSignal,
  ): Promise<SocialPost> => {
    const site = input.site ?? this.matchSocialUrl(input.url);
    if (!site) {
      throw new BrowserActionError(
        'adapter_unavailable',
        `No social site adapter matches URL: ${input.url}`,
        { url: input.url },
      );
    }
    try {
      return await this.engine.run(site, 'read_post', input, signal);
    } catch (error) {
      this.maybeTriggerTakeoverOnError(error, site, input.url);
      throw error;
    }
  };

  getSocialTrending = async (
    site: SiteId,
    input: SocialTrendingInput = {},
    signal?: AbortSignal,
  ): Promise<SocialTrendingResult> => {
    try {
      return await this.engine.run(site, 'trending', input, signal);
    } catch (error) {
      this.maybeTriggerTakeoverOnError(error, site);
      throw error;
    }
  };

  prepareSocialPublish = async (
    payload: SocialDraftPayload,
    signal?: AbortSignal,
  ): Promise<SocialDraftPreparationResult> => {
    try {
      const draftPlan = this.engine.buildDraftFillPlan(payload);
      const draftFillScript = buildDraftReplayScript(payload.site, draftPlan.script);
      const prepared = await this.engine.run(payload.site, 'prepare_publish', payload, signal);
      // Mandatory User Preview & Takeover gate: open the pre-filled editor for explicit user review.
      this.openTab(prepared.handoffUrl, {
        uaMode: 'desktop',
        title: prepared.editorTitle,
        activate: true,
      });
      this.requestTakeover({
        reason: 'publish_confirmation',
        siteId: payload.site,
        url: prepared.handoffUrl,
        title: prepared.editorTitle,
        message:
          prepared.notes ??
          'Draft filled in the creator editor. Review it and tap Publish yourself if ready.',
        draftSummary: {
          editorTitle: prepared.editorTitle,
          filledFields: prepared.filledFields,
          warnings: prepared.warnings,
          draftSaved: prepared.draftSaved,
        },
        draftFillScript,
        draftFillWaitMs: draftPlan.waitAfterLoadMs ?? 800,
      });
      return prepared;
    } catch (error) {
      this.maybeTriggerTakeoverOnError(error, payload.site, payload.targetUrl);
      throw error;
    }
  };

  openForLogin = (input: OpenForLoginInput): AgentBrowserTakeoverRequest => {
    const channel = input.site
      ? SOCIAL_CHANNEL_DEFINITIONS.find((item) => item.siteId === input.site)
      : undefined;
    const url = normalizeBrowserUrl(input.url || channel?.loginUrl || DEFAULT_BROWSER_HOME_URL);
    const siteId = input.site ?? this.matchSocialUrl(url);
    const title = input.title || channel?.name || url;
    const reason = input.reason ?? 'login_required';
    const message =
      input.message ||
      `Sign in or complete verification for ${title} inside Cherry's persistent Agent Browser, then tap Done to continue.`;

    this.openTab(url, { uaMode: 'auto', title, activate: true });
    return this.requestTakeover({
      reason,
      ...(siteId ? { siteId } : {}),
      url,
      title,
      message,
    });
  };

  extractReadablePage = async (
    url: string,
    options?: { userAgentMode?: UserAgentMode; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<GeneralPageExtractionResult> => {
    if (!this.bridge.isReady()) {
      throw new BrowserActionError(
        'bridge_unavailable',
        'Persistent Agent Browser is not mounted yet.',
        { url },
      );
    }
    const evalResult = await this.bridge.executeInPage<{
      url?: string;
      title?: string;
      content?: string;
      truncated?: boolean;
    }>(
      {
        url,
        script: buildGeneralPageExtractScript(),
        userAgentMode: options?.userAgentMode ?? 'auto',
        waitAfterLoadMs: 900,
        timeoutMs: options?.timeoutMs ?? DEFAULT_EVAL_TIMEOUT_MS,
      },
      signal,
    );
    const raw = evalResult.data ?? {};
    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    if (!content) {
      throw new BrowserActionError(
        'script_error',
        'Persistent WebView extracted no readable text from the page.',
        { url: evalResult.finalUrl || url },
      );
    }
    return {
      url,
      finalUrl: evalResult.finalUrl || raw.url || url,
      title: raw.title || evalResult.title || url,
      content,
      ...(raw.truncated ? { truncated: true } : {}),
    };
  };

  dispose(): void {
    if (this.activePending) {
      this.settleActiveError('bridge_unavailable', 'Agent Browser runtime stopped.');
    }
    while (this.pendingQueue.length > 0) {
      const queued = this.pendingQueue.shift()!;
      queued.cleanupAbort?.();
      queued.reject(
        new BrowserActionError('bridge_unavailable', 'Agent Browser runtime stopped.', {
          siteId: queued.command.siteId,
          url: queued.command.url,
        }),
      );
    }
    this.bridgeOwners.clear();
    this.listeners.clear();
  }

  private maybeTriggerTakeoverOnError(error: unknown, site?: SiteId, fallbackUrl?: string): void {
    if (!isBrowserActionError(error) || !error.requiresUserTakeover) return;
    const channel = site
      ? SOCIAL_CHANNEL_DEFINITIONS.find((item) => item.siteId === site)
      : undefined;
    const url = error.url || fallbackUrl || channel?.loginUrl || DEFAULT_BROWSER_HOME_URL;
    this.requestTakeover({
      reason: error.code as 'login_required' | 'captcha_required' | 'risk_control_blocked',
      ...(site ? { siteId: site } : {}),
      url,
      title: channel?.name ?? url,
      message: error.message,
    });
  }

  private enqueueBridgeEval<TData>(
    request: BrowserPageEvalRequest,
    signal?: AbortSignal,
  ): Promise<BrowserPageEvalResult<TData>> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error('Aborted'));
    }
    if (this.bridgeOwners.size === 0) {
      return Promise.reject(
        new BrowserActionError(
          'bridge_unavailable',
          'Persistent Agent Browser surface is not mounted yet.',
          { siteId: request.siteId, url: request.url },
        ),
      );
    }

    const requestId = `eval-${++this.sequence}`;
    const command: AgentBrowserBridgeCommand = {
      requestId,
      kind: 'eval',
      url: request.url,
      script: buildEvalWrapperScript(requestId, request.script),
      ...(request.siteId ? { siteId: request.siteId } : {}),
      userAgentMode: request.userAgentMode ?? 'auto',
      waitAfterLoadMs: request.waitAfterLoadMs ?? 800,
      visible: request.visible === true,
    };

    return this.enqueueCommand<TData>(
      command,
      request.timeoutMs ?? DEFAULT_EVAL_TIMEOUT_MS,
      signal,
    );
  }

  private async clearDomainStorage(domain: string, signal?: AbortSignal): Promise<void> {
    const requestId = `clear-${++this.sequence}`;
    const command: AgentBrowserBridgeCommand = {
      requestId,
      kind: 'clear_storage',
      url: `https://${domain}/`,
      script: buildDomainStorageClearScript(requestId),
      userAgentMode: 'auto',
      waitAfterLoadMs: 300,
      visible: false,
    };
    await this.enqueueCommand(command, 10_000, signal);
  }

  private enqueueCommand<TData>(
    command: AgentBrowserBridgeCommand,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<BrowserPageEvalResult<TData>> {
    return new Promise((resolve, reject) => {
      const entry: PendingEvalEntry = {
        command,
        timeoutMs,
        resolve: resolve as (value: BrowserPageEvalResult<unknown>) => void,
        reject,
        timer: null,
      };
      if (signal) {
        const onAbort = () => {
          const idx = this.pendingQueue.indexOf(entry);
          if (idx >= 0) {
            this.pendingQueue.splice(idx, 1);
            reject(signal.reason ?? new Error('Aborted'));
            return;
          }
          if (this.activePending === entry) {
            this.cleanupEntry(entry);
            this.activePending = null;
            reject(signal.reason ?? new Error('Aborted'));
            this.pumpNextCommand();
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanupAbort = () => signal.removeEventListener('abort', onAbort);
      }

      this.pendingQueue.push(entry);
      if (!this.activePending) {
        this.pumpNextCommand();
      }
    });
  }

  private pumpNextCommand(): void {
    if (this.activePending || this.pendingQueue.length === 0) {
      this.publish();
      return;
    }
    const next = this.pendingQueue.shift()!;
    this.activePending = next;
    next.timer = setTimeout(() => {
      if (this.activePending === next) {
        this.settleActiveError(
          'page_timeout',
          `Timed out waiting for Agent Browser page (${next.command.url}).`,
          next.command.url,
        );
      }
    }, next.timeoutMs);
    this.publish();
  }

  private completeActiveEntry(
    entry: PendingEvalEntry,
    result: BrowserPageEvalResult<unknown>,
  ): void {
    this.cleanupEntry(entry);
    this.activePending = null;
    entry.resolve(result);
    this.pumpNextCommand();
  }

  private settleActiveError(code: BrowserActionErrorCode, message: string, url?: string): void {
    const entry = this.activePending;
    if (!entry) return;
    this.cleanupEntry(entry);
    this.activePending = null;
    entry.reject(
      new BrowserActionError(code, message, {
        siteId: entry.command.siteId,
        url: url ?? entry.command.url,
      }),
    );
    this.pumpNextCommand();
  }

  private cleanupEntry(entry: PendingEvalEntry): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.cleanupAbort?.();
    entry.cleanupAbort = undefined;
  }

  private updateChannelState(
    siteId: SiteId,
    state: ChannelSessionStatus['state'],
    accountLabel?: string | null,
  ): void {
    this.channels = this.channels.map((channel) => {
      if (channel.siteId !== siteId) return channel;
      const { accountLabel: previousLabel, ...rest } = channel;
      const nextLabel = accountLabel === null ? undefined : (accountLabel ?? previousLabel);
      return {
        ...rest,
        state,
        ...(nextLabel !== undefined ? { accountLabel: nextLabel } : {}),
        lastCheckedAt: Date.now(),
      };
    });
    this.publish();
  }

  private buildSnapshot(): AgentBrowserStateSnapshot {
    return {
      bridgeReady: this.bridge.isReady(),
      tabs: this.tabs,
      activeTabId: this.activeTabId,
      bookmarks: this.bookmarks,
      channels: this.channels,
      activeTakeover: this.activeTakeover,
      pendingCommand: this.activePending?.command ?? null,
    };
  }

  private publish(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createAgentBrowserRuntime(
  options?: AgentBrowserRuntimeOptions,
): AgentBrowserRuntime {
  return new AgentBrowserRuntime(options);
}
