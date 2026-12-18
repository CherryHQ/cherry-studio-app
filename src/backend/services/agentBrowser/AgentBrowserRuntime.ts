import {
  assertPublishGateCompliance,
  type AgentBrowserHandoffReason,
  BROWSER_START_PAGE_URL,
  BrowserActionError,
  type BrowserActionErrorCode,
  type BrowserBookmark,
  type BrowserPageBridge,
  type BrowserPageEvalRequest,
  type BrowserPageEvalResult,
  type BrowserTab,
  buildDomainStorageClearScript,
  buildEvalWrapperScript,
  buildGeneralPageExtractScript,
  type ChannelSessionStatus,
  createDefaultSiteAdapterRegistry,
  createInitialChannelStatuses,
  DEFAULT_BROWSER_BOOKMARKS,
  DEFAULT_BROWSER_HOME_URL,
  type GeneralPageExtractionResult,
  isBrowserActionError,
  isBrowserStartPageUrl,
  isDraftEditorUrl,
  parseBridgeMessage,
  PerSiteSerialQueue,
  PUBLISH_CONFIRMATION_STATUS,
  type SerialQueueOptions,
  SiteAdapterEngine,
  type SiteCommand,
  type SiteCommandInputMap,
  type SiteCommandOutputMap,
  type SiteId,
  SOCIAL_CHANNEL_DEFINITIONS,
  type SocialChannelDefinition,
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
import { randomUUID } from 'expo-crypto';

import { isPublicWebUrl } from '@/backend/services/http';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type {
  AgentBrowserBridgeCommand,
  AgentBrowserModule,
  AgentBrowserStateSnapshot,
  AgentBrowserTakeoverRequest,
  OpenForLoginInput,
} from '@/shared/contracts/agentBrowser';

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
  if (isBrowserStartPageUrl(trimmed)) return BROWSER_START_PAGE_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
}

function findChannel(siteId?: SiteId): SocialChannelDefinition | undefined {
  return siteId ? SOCIAL_CHANNEL_DEFINITIONS.find((item) => item.siteId === siteId) : undefined;
}

/**
 * Backend runtime owning persistent-login Agent Browser state, mounted WebView bridge RPC queue,
 * SiteAdapterEngine execution, and mandatory User Preview & Takeover overlay requests.
 */
export class AgentBrowserRuntime implements AgentBrowserModule {
  private readonly listeners = new Set<() => void>();
  private readonly bridgeOwners = new Set<string>();
  private readonly pendingQueue: PendingEvalEntry[] = [];
  private readonly takeoverQueue: AgentBrowserTakeoverRequest[] = [];
  private readonly lifetime = new AbortController();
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

    const initialTab = this.createTab('tab-1', BROWSER_START_PAGE_URL, {
      title: '',
      isLoading: false,
    });
    this.tabs = [initialTab];
    this.activeTabId = initialTab.id;
    this.bookmarks = [...DEFAULT_BROWSER_BOOKMARKS];
    this.channels = createInitialChannelStatuses();
    this.snapshot = this.buildSnapshot();
  }

  getSnapshot = (): AgentBrowserStateSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  isBridgeReady = (): boolean => !this.lifetime.signal.aborted && this.bridge.isReady();

  isNavigationAllowed = (
    url: string,
    siteId?: SiteId,
    handoffReason?: AgentBrowserHandoffReason,
  ): boolean => {
    try {
      if (!isPublicWebUrl(new URL(url))) return false;
      const adapter = siteId && this.registry.get(siteId);
      if (handoffReason === 'publish_confirmation') {
        return (
          adapter?.matchUrl(url) === true &&
          adapter.draftEditorUrls?.some((editor) => isDraftEditorUrl(url, editor)) === true
        );
      }
      // The registry may explicitly name a separate sign-in provider (e.g. YouTube).
      return (
        siteId === undefined ||
        adapter?.matchUrl(url) === true ||
        (handoffReason !== undefined && adapter?.loginUrl === url)
      );
    } catch {
      return false;
    }
  };

  private assertNavigationAllowed(
    url: string,
    siteId?: SiteId,
    handoffReason?: AgentBrowserHandoffReason,
  ): void {
    if (!this.isNavigationAllowed(url, siteId, handoffReason)) {
      throw new BrowserActionError(
        'navigation_blocked',
        'URL is not a public web address owned by the requested site.',
        { url, siteId },
      );
    }
  }

  registerBridge = (ownerId: string): (() => void) => {
    this.lifetime.signal.throwIfAborted();
    this.bridgeOwners.add(ownerId);
    this.publish();
    return () => {
      this.bridgeOwners.delete(ownerId);
      if (this.bridgeOwners.size === 0)
        this.rejectPendingCommands('Agent Browser WebView unmounted.');
      this.publish();
    };
  };

  resolveBridgeMessage = (rawMessage: string): void => {
    const parsed = parseBridgeMessage(rawMessage);
    if (!parsed || !this.activePending || this.activePending.command.requestId !== parsed.requestId)
      return;

    const entry = this.activePending;
    if ((parsed.type === 'storage_cleared') !== (entry.command.kind === 'clear_storage')) return;
    if (parsed.type === 'storage_cleared') {
      if (!parsed.ok || parsed.origin !== new URL(entry.command.url).origin) {
        this.settleActiveError('script_error', 'Failed to clear storage for the requested origin.');
        return;
      }
      this.completeActiveEntry(entry, {
        ok: true,
        finalUrl: parsed.origin,
        title: '',
        data: { cleared: parsed.ok },
      });
      return;
    }

    if (!this.isNavigationAllowed(parsed.finalUrl, entry.command.siteId)) {
      this.settleActiveError('navigation_blocked', 'Unexpected browser destination.');
      return;
    }
    if (parsed.ok) {
      this.completeActiveEntry(entry, {
        ok: true,
        finalUrl: parsed.finalUrl,
        title: parsed.title,
        data: parsed.data,
      });
      return;
    }

    const code: BrowserActionErrorCode = parsed.errorCode ?? 'script_error';
    this.settleActiveError(
      code,
      parsed.errorMessage || `Browser script failed (${code}).`,
      parsed.finalUrl,
    );
  };

  failPendingCommand = (requestId: string, code: BrowserActionErrorCode, message: string): void => {
    if (!this.activePending || this.activePending.command.requestId !== requestId) return;
    this.settleActiveError(code, message, this.activePending.command.url);
  };

  openTab = (
    rawUrl: string,
    options?: { uaMode?: UserAgentMode; title?: string; activate?: boolean },
  ): BrowserTab => {
    const startPage = isBrowserStartPageUrl(rawUrl);
    const tab = this.createTab(`tab-${++this.sequence + 1}`, rawUrl, {
      title: options?.title,
      uaMode: options?.uaMode,
      isLoading: !startPage,
    });
    this.tabs = [...(this.tabs.length >= MAX_TABS ? this.tabs.slice(1) : this.tabs), tab];
    if (options?.activate !== false) this.activeTabId = tab.id;
    this.publish();
    return tab;
  };

  selectTab = (tabId: string): void => {
    if (!this.tabs.some((tab) => tab.id === tabId) || this.activeTabId === tabId) return;
    this.restoreTab(tabId);
    this.publish();
  };

  closeTab = (tabId: string): void => {
    if (this.tabs.length <= 1) {
      this.navigateTab(tabId, BROWSER_START_PAGE_URL, { title: '', uaMode: 'auto' });
      return;
    }
    const index = this.tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return;
    const nextTabs = this.tabs.filter((tab) => tab.id !== tabId);
    this.tabs = nextTabs;
    if (this.activeTabId === tabId) {
      const fallback = nextTabs[Math.max(0, index - 1)] ?? nextTabs[0];
      if (fallback) this.restoreTab(fallback.id);
    }
    this.publish();
  };

  navigateTab = (
    tabId: string,
    rawUrl: string,
    options?: { title?: string; uaMode?: UserAgentMode },
  ): void => {
    const nextUrl = normalizeBrowserUrl(rawUrl);
    const startPage = isBrowserStartPageUrl(nextUrl);
    const siteId = startPage ? undefined : this.matchSocialUrl(nextUrl);
    this.patchTab(tabId, (tab) => ({
      ...tab,
      sourceUri: nextUrl,
      navigationSequence: tab.navigationSequence + 1,
      url: nextUrl,
      ...(options?.title !== undefined ? { title: options.title } : startPage ? { title: '' } : {}),
      ...(options?.uaMode !== undefined ? { uaMode: options.uaMode } : {}),
      canGoBack: false,
      canGoForward: false,
      isLoading: !startPage,
      siteId,
    }));
  };

  updateTab = (
    tabId: string,
    patch: Partial<
      Pick<BrowserTab, 'url' | 'title' | 'uaMode' | 'canGoBack' | 'canGoForward' | 'isLoading'>
    >,
  ): void => {
    this.patchTab(tabId, (tab) => {
      const nextUrl = patch.url ? normalizeBrowserUrl(patch.url) : tab.url;
      return {
        ...tab,
        ...patch,
        url: nextUrl,
        siteId: this.matchSocialUrl(nextUrl),
      };
    });
  };

  setTabUaMode = (tabId: string, mode: UserAgentMode): void => {
    this.patchTab(tabId, (tab) => ({
      ...tab,
      sourceUri: tab.url,
      uaMode: mode,
      canGoBack: false,
      canGoForward: false,
    }));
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

  clearChannelSession = async (
    siteId: SiteId,
    signal?: AbortSignal,
  ): Promise<'cleared' | 'partial'> => {
    const channel = findChannel(siteId);
    if (!channel) {
      throw new BrowserActionError('adapter_unavailable', `Unknown social channel: ${siteId}`, {
        siteId,
      });
    }
    if (!this.isBridgeReady()) {
      throw new BrowserActionError(
        'bridge_unavailable',
        'Cannot clear site storage without the browser.',
        { siteId },
      );
    }
    // Storage is origin-scoped. Never clear a third-party identity provider's storage.
    const hosts = new Set<string>();
    const editors = this.registry.get(siteId)?.draftEditorUrls ?? [];
    for (const url of [channel.loginUrl, channel.creatorPortalUrl, ...editors]) {
      if (url && this.isNavigationAllowed(url, siteId)) hosts.add(new URL(url).hostname);
    }
    if (!hosts.size) hosts.add(channel.domain);
    this.updateChannelState(siteId, 'unknown', null);
    try {
      for (const host of hosts) {
        await this.bridge.clearDomainSession(host, signal);
      }
      signal?.throwIfAborted();
      this.lifetime.signal.throwIfAborted();
      if (!this.onClearNativeCookies) return 'partial';
      await this.onClearNativeCookies(channel.domain);
      this.updateChannelState(siteId, 'login_required', null);
      return 'cleared';
    } finally {
      this.publish();
    }
  };

  markChannelSignedIn = (siteId: SiteId, accountLabel?: string): void => {
    this.updateChannelState(siteId, 'signed_in', accountLabel);
    this.publish();
  };

  requestTakeover = (
    request: Omit<AgentBrowserTakeoverRequest, 'id' | 'createdAt'>,
  ): AgentBrowserTakeoverRequest => {
    this.lifetime.signal.throwIfAborted();
    const url = request.url.trim();
    this.assertNavigationAllowed(url, request.siteId, request.reason);
    if ((request.reason === 'publish_confirmation') !== Boolean(request.draftFillScript)) {
      throw new BrowserActionError('navigation_blocked', 'Missing approved draft editor.');
    }
    const siteId = request.siteId ?? this.matchSocialUrl(url);
    const takeover: AgentBrowserTakeoverRequest = {
      ...request,
      id: randomUUID(),
      url,
      ...(siteId ? { siteId } : {}),
      createdAt: Date.now(),
    };
    if (this.activeTakeover) {
      this.takeoverQueue.push(takeover);
      return takeover;
    }
    this.activeTakeover = takeover;
    this.publish();
    return takeover;
  };

  resolveTakeover = (takeoverId: string, outcome: 'completed' | 'cancelled'): void => {
    if (!this.activeTakeover || this.activeTakeover.id !== takeoverId) return;
    const { reason, siteId } = this.activeTakeover;
    if (outcome === 'completed' && siteId && reason !== 'publish_confirmation') {
      this.updateChannelState(siteId, 'unknown', null);
    }
    this.activeTakeover = this.takeoverQueue.shift() ?? null;
    this.publish();
  };

  setTakeoverMinimized = (takeoverId: string, minimized: boolean): void => {
    const current = this.activeTakeover;
    if (!current || current.id !== takeoverId || Boolean(current.minimized) === minimized) return;
    this.activeTakeover = { ...current, minimized };
    this.publish();
  };

  matchSocialUrl = (url: string): SiteId | undefined => this.engine.matchUrl(url)?.site;

  searchSocial = (
    site: SiteId,
    input: SocialSearchInput,
    signal?: AbortSignal,
  ): Promise<SocialSearchResult> => this.runSiteCommand(site, 'search', input, undefined, signal);

  readSocialPost = (
    input: SocialReadPostInput & { site?: SiteId },
    signal?: AbortSignal,
  ): Promise<SocialPost> => {
    const site = input.site ?? this.matchSocialUrl(input.url);
    if (!site) {
      return Promise.reject(
        new BrowserActionError(
          'adapter_unavailable',
          `No social site adapter matches URL: ${input.url}`,
          { url: input.url },
        ),
      );
    }
    return this.runSiteCommand(site, 'read_post', input, input.url, signal);
  };

  getSocialTrending = (
    site: SiteId,
    input: SocialTrendingInput = {},
    signal?: AbortSignal,
  ): Promise<SocialTrendingResult> =>
    this.runSiteCommand(site, 'trending', input, undefined, signal);

  prepareSocialPublish = async (
    payload: SocialDraftPayload,
    signal?: AbortSignal,
  ): Promise<SocialDraftPreparationResult> => {
    const plan = this.engine.buildDraftFillPlan(payload);
    this.assertNavigationAllowed(plan.targetUrl, payload.site);
    if (!this.isBridgeReady()) {
      throw new BrowserActionError('bridge_unavailable', 'The browser is not mounted.', {
        siteId: payload.site,
      });
    }
    const linked = linkAbortSignals(
      signal ? [signal, this.lifetime.signal] : [this.lifetime.signal],
    );
    try {
      return await this.engine.queue.enqueue(
        payload.site,
        async () => {
          const title = findChannel(payload.site)?.name ?? payload.site;
          const takeover = this.requestTakeover({
            reason: 'publish_confirmation',
            siteId: payload.site,
            url: plan.targetUrl,
            title,
            message: 'Review the draft in the visible editor. Only the user can publish it.',
            draftFillScript: plan.script,
            draftFillWaitMs: plan.waitAfterLoadMs,
          });
          // The visible editor has not run yet. Do not claim any fields were filled or saved.
          return assertPublishGateCompliance({
            status: PUBLISH_CONFIRMATION_STATUS,
            takeoverId: takeover.id,
            site: payload.site,
            handoffUrl: takeover.url,
            editorTitle: title,
            filledFields: [],
            draftSaved: false,
            autoPublished: false,
            requiresUserConfirmation: true,
            warnings: [],
            notes: takeover.message,
          });
        },
        linked.signal,
      );
    } finally {
      linked.dispose();
    }
  };

  openForLogin = (input: OpenForLoginInput): AgentBrowserTakeoverRequest => {
    const channel = findChannel(input.site);
    const url = (input.url ?? channel?.loginUrl ?? DEFAULT_BROWSER_HOME_URL).trim();
    const siteId = input.site ?? this.matchSocialUrl(url);
    const title = input.title || channel?.name || url;
    const existing = [this.activeTakeover, ...this.takeoverQueue].find(
      (item) =>
        item &&
        item.reason === (input.reason ?? 'login_required') &&
        item.siteId === siteId &&
        item.url === url,
    );
    if (existing) {
      this.setTakeoverMinimized(existing.id, false);
      return existing;
    }
    return this.requestTakeover({
      reason: input.reason ?? 'login_required',
      ...(siteId ? { siteId } : {}),
      url,
      title,
      message:
        input.message ||
        `Sign in or complete verification for ${title} inside Cherry's persistent Agent Browser, then tap Done to continue.`,
    });
  };

  extractReadablePage = async (
    url: string,
    options?: { userAgentMode?: UserAgentMode; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<GeneralPageExtractionResult> => {
    const siteId = this.matchSocialUrl(url);
    this.assertNavigationAllowed(url, siteId);
    if (!this.isBridgeReady()) {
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
        siteId,
        script: buildGeneralPageExtractScript(),
        userAgentMode: options?.userAgentMode ?? 'auto',
        waitAfterLoadMs: 900,
        timeoutMs: options?.timeoutMs ?? DEFAULT_EVAL_TIMEOUT_MS,
      },
      signal,
    );
    this.assertNavigationAllowed(evalResult.finalUrl, siteId);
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
      finalUrl: evalResult.finalUrl,
      title: raw.title || evalResult.title || url,
      content,
      ...(raw.truncated ? { truncated: true } : {}),
    };
  };

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort(
      new BrowserActionError('bridge_unavailable', 'Agent Browser runtime stopped.'),
    );
    this.bridgeOwners.clear();
    this.rejectPendingCommands('Agent Browser runtime stopped.');
    this.activeTakeover = null;
    this.takeoverQueue.length = 0;
    this.publish();
    this.listeners.clear();
  }

  private rejectPendingCommands(message: string): void {
    const pending = this.pendingQueue.splice(0);
    if (this.activePending) pending.unshift(this.activePending);
    this.activePending = null;
    for (const entry of pending) {
      this.cleanupEntry(entry);
      entry.reject(
        new BrowserActionError('bridge_unavailable', message, {
          siteId: entry.command.siteId,
          url: entry.command.url,
        }),
      );
    }
  }

  private restoreTab(tabId: string): void {
    // Switching tabs remounts the native WebView. Its old navigation stack is gone.
    this.activeTabId = tabId;
    this.tabs = this.tabs.map((tab) =>
      tab.id === tabId
        ? {
            ...tab,
            sourceUri: tab.url,
            canGoBack: false,
            canGoForward: false,
            isLoading: !isBrowserStartPageUrl(tab.url),
          }
        : tab,
    );
  }

  private createTab(
    id: string,
    rawUrl: string,
    options: { title?: string; uaMode?: UserAgentMode; isLoading: boolean },
  ): BrowserTab {
    const url = normalizeBrowserUrl(rawUrl);
    const startPage = isBrowserStartPageUrl(url);
    const siteId = startPage ? undefined : this.matchSocialUrl(url);
    return {
      id,
      sourceUri: url,
      navigationSequence: 1,
      url,
      title: options.title?.trim() || (startPage ? '' : url),
      uaMode: options.uaMode ?? 'auto',
      canGoBack: false,
      canGoForward: false,
      isLoading: startPage ? false : options.isLoading,
      ...(siteId ? { siteId } : {}),
      updatedAt: Date.now(),
    };
  }

  private patchTab(tabId: string, updater: (tab: BrowserTab) => BrowserTab): void {
    let changed = false;
    this.tabs = this.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      changed = true;
      return { ...updater(tab), updatedAt: Date.now() };
    });
    if (changed) this.publish();
  }

  private async runSiteCommand<TCommand extends Exclude<SiteCommand, 'prepare_publish'>>(
    site: SiteId,
    command: TCommand,
    input: SiteCommandInputMap[TCommand],
    fallbackUrl: string | undefined,
    signal?: AbortSignal,
  ): Promise<SiteCommandOutputMap[TCommand]> {
    if (fallbackUrl !== undefined) this.assertNavigationAllowed(fallbackUrl, site);
    const linked = linkAbortSignals(
      signal ? [signal, this.lifetime.signal] : [this.lifetime.signal],
    );
    try {
      return await this.engine.run(site, command, input, linked.signal);
    } catch (error) {
      if (!linked.signal.aborted) this.maybeTriggerTakeoverOnError(error, site, fallbackUrl);
      throw error;
    } finally {
      linked.dispose();
    }
  }

  private maybeTriggerTakeoverOnError(error: unknown, site?: SiteId, fallbackUrl?: string): void {
    if (!isBrowserActionError(error) || !error.requiresUserTakeover) return;
    const channel = findChannel(site);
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
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('Aborted'));
    if (request.visible) {
      return Promise.reject(
        new BrowserActionError(
          'navigation_blocked',
          'A visible command cannot execute in the background.',
        ),
      );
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
    return this.enqueueCommand<TData>(
      {
        requestId,
        kind: 'eval',
        url: request.url,
        script: buildEvalWrapperScript(requestId, request.script),
        ...(request.siteId ? { siteId: request.siteId } : {}),
        userAgentMode: request.userAgentMode ?? 'auto',
        waitAfterLoadMs: request.waitAfterLoadMs ?? 800,
      },
      request.timeoutMs ?? DEFAULT_EVAL_TIMEOUT_MS,
      signal,
    );
  }

  private async clearDomainStorage(domain: string, signal?: AbortSignal): Promise<void> {
    const requestId = `clear-${++this.sequence}`;
    await this.enqueueCommand(
      {
        requestId,
        kind: 'clear_storage',
        url: `https://${domain}/`,
        script: buildDomainStorageClearScript(requestId, `https://${domain}`),
        userAgentMode: 'auto',
        waitAfterLoadMs: 300,
      },
      10_000,
      signal,
    );
  }

  private enqueueCommand<TData>(
    command: AgentBrowserBridgeCommand,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<BrowserPageEvalResult<TData>> {
    return new Promise((resolve, reject) => {
      this.lifetime.signal.throwIfAborted();
      signal?.throwIfAborted();
      this.assertNavigationAllowed(command.url, command.siteId);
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
      if (!this.activePending) this.pumpNextCommand();
    });
  }

  private pumpNextCommand(): void {
    if (this.lifetime.signal.aborted) return;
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
    const siteId = entry.command.siteId;
    if (siteId && code === 'login_required')
      this.updateChannelState(siteId, 'login_required', null);
    if (siteId && (code === 'captcha_required' || code === 'risk_control_blocked')) {
      this.updateChannelState(siteId, 'captcha_required', null);
    }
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
  }

  private buildSnapshot(): AgentBrowserStateSnapshot {
    return {
      bridgeReady: this.isBridgeReady(),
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
    for (const listener of this.listeners) listener();
  }
}

export function createAgentBrowserRuntime(
  options?: AgentBrowserRuntimeOptions,
): AgentBrowserRuntime {
  return new AgentBrowserRuntime(options);
}
