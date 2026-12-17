import {
  assertDraftOnlyScript,
  assertPublishGateCompliance,
  isDraftEditorUrl,
  validateSocialPost,
  validateSocialSearchResult,
  validateSocialTrendingResult,
} from '../publishGate';
import { PerSiteSerialQueue, type SerialQueueOptions } from '../serialQueue';
import {
  BrowserActionError,
  type BrowserPageBridge,
  type SiteAdapter,
  type SiteCommand,
  type SiteCommandInputMap,
  type SiteCommandOutputMap,
  type SiteId,
  type SiteScriptPlan,
  type SocialDraftPayload,
  type SocialDraftPreparationResult,
  type SocialPost,
  type SocialSearchResult,
  type SocialTrendingResult,
} from '../types';
import { bilibiliAdapter } from './bilibili';
import { jikeAdapter } from './jike';
import { P1_SITE_ADAPTERS } from './p1Adapters';
import { weiboAdapter } from './weibo';
import { xAdapter } from './x';
import { xiaohongshuAdapter } from './xiaohongshu';
import { zhihuAdapter } from './zhihu';

export function createDefaultSiteAdapters(): readonly SiteAdapter[] {
  return [
    xiaohongshuAdapter,
    zhihuAdapter,
    bilibiliAdapter,
    weiboAdapter,
    jikeAdapter,
    xAdapter,
    ...P1_SITE_ADAPTERS,
  ];
}

export class SiteAdapterRegistry {
  private readonly adapters = new Map<SiteId, SiteAdapter>();

  constructor(initialAdapters: readonly SiteAdapter[] = createDefaultSiteAdapters()) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  register(adapter: SiteAdapter): void {
    this.adapters.set(adapter.site, adapter);
  }

  get(site: SiteId): SiteAdapter | undefined {
    return this.adapters.get(site);
  }

  list(): readonly SiteAdapter[] {
    return [...this.adapters.values()];
  }

  matchUrl(url: string): SiteAdapter | undefined {
    for (const adapter of this.adapters.values()) {
      if (adapter.matchUrl(url)) return adapter;
    }
    return undefined;
  }
}

export function createDefaultSiteAdapterRegistry(): SiteAdapterRegistry {
  return new SiteAdapterRegistry(createDefaultSiteAdapters());
}

export type SiteAdapterEngineOptions = {
  registry?: SiteAdapterRegistry;
  queue?: PerSiteSerialQueue;
  queueOptions?: SerialQueueOptions;
};

/**
 * Coordinates site adapter discovery, single-slot per-site serial throttling,
 * in-page WebView execution, schema validation, and the hard draft-only publish gate.
 */
export class SiteAdapterEngine {
  readonly registry: SiteAdapterRegistry;
  readonly queue: PerSiteSerialQueue;

  constructor(
    private readonly bridge: BrowserPageBridge,
    options?: SiteAdapterEngineOptions,
  ) {
    this.registry = options?.registry ?? createDefaultSiteAdapterRegistry();
    this.queue = options?.queue ?? new PerSiteSerialQueue(options?.queueOptions);
  }

  isBridgeReady(): boolean {
    return this.bridge.isReady();
  }

  matchUrl(url: string): SiteAdapter | undefined {
    return this.registry.matchUrl(url);
  }

  /**
   * Builds and statically validates the draft-only fill plan for a site.
   * Enforces same-site `targetUrl` ownership and the hard draft-only script invariant
   * so visible preview/takeover surfaces can safely replay the exact draft fill.
   */
  buildDraftFillPlan(payload: SocialDraftPayload): SiteScriptPlan {
    const adapter = this.registry.get(payload.site);
    if (!adapter) {
      throw new BrowserActionError(
        'adapter_unavailable',
        `No site adapter registered for "${payload.site}".`,
        { siteId: payload.site },
      );
    }
    const plan = adapter.buildCommand('prepare_publish', payload);
    this.assertSiteTarget(adapter, plan.targetUrl);
    if (
      !plan.requiresVisibleSurface ||
      !isDraftEditorUrl(plan.targetUrl, payload.targetUrl ?? plan.targetUrl)
    ) {
      throw new BrowserActionError(
        'navigation_blocked',
        'Draft requires the expected HTTPS editor.',
        { siteId: payload.site },
      );
    }
    assertDraftOnlyScript(payload.site, plan.script);
    return plan;
  }

  async run<TCommand extends SiteCommand>(
    site: SiteId,
    command: TCommand,
    input: SiteCommandInputMap[TCommand],
    signal?: AbortSignal,
  ): Promise<SiteCommandOutputMap[TCommand]> {
    const adapter = this.registry.get(site);
    if (!adapter) {
      throw new BrowserActionError(
        'adapter_unavailable',
        `No site adapter registered for "${site}".`,
        { siteId: site },
      );
    }

    const plan =
      command === 'prepare_publish'
        ? this.buildDraftFillPlan(input as SocialDraftPayload)
        : adapter.buildCommand(command, input);
    this.assertSiteTarget(adapter, plan.targetUrl);

    if (!this.bridge.isReady()) {
      throw new BrowserActionError(
        'bridge_unavailable',
        'Persistent Agent Browser surface is not mounted yet. Open Agent Browser and try again.',
        { siteId: site, url: plan.targetUrl },
      );
    }

    const evalResult = await this.queue.enqueue(
      site,
      () =>
        this.bridge.executeInPage(
          {
            url: plan.targetUrl,
            script: plan.script,
            siteId: site,
            userAgentMode: plan.userAgentMode,
            waitAfterLoadMs: plan.waitAfterLoadMs,
            timeoutMs: plan.timeoutMs,
            visible: plan.requiresVisibleSurface,
          },
          signal,
        ),
      signal,
    );

    this.assertSiteTarget(adapter, evalResult.finalUrl);
    if (command === 'prepare_publish' && !isDraftEditorUrl(evalResult.finalUrl, plan.targetUrl)) {
      throw new BrowserActionError(
        'navigation_blocked',
        'Draft editor changed during navigation.',
        { siteId: site },
      );
    }
    const normalized = adapter.normalizeResult(
      command,
      evalResult.data,
      evalResult.finalUrl,
      input,
    );

    switch (command) {
      case 'search':
        return validateSocialSearchResult(
          normalized as SocialSearchResult,
        ) as SiteCommandOutputMap[TCommand];
      case 'read_post':
        return validateSocialPost(normalized as SocialPost) as SiteCommandOutputMap[TCommand];
      case 'trending':
        return validateSocialTrendingResult(
          normalized as SocialTrendingResult,
        ) as SiteCommandOutputMap[TCommand];
      case 'prepare_publish': {
        const draft = assertPublishGateCompliance(normalized as SocialDraftPreparationResult);
        if (draft.site !== site || !isDraftEditorUrl(draft.handoffUrl, plan.targetUrl)) {
          throw new BrowserActionError('navigation_blocked', 'Unexpected draft handoff.', {
            siteId: site,
          });
        }
        return draft as SiteCommandOutputMap[TCommand];
      }
    }
  }

  private assertSiteTarget(adapter: SiteAdapter, targetUrl: string): void {
    const trimmed = targetUrl.trim();
    if (!/^https?:\/\//i.test(trimmed) || !adapter.matchUrl(trimmed)) {
      throw new BrowserActionError(
        'navigation_blocked',
        `Cross-site targetUrl "${targetUrl}" does not match ${adapter.site} domains.`,
        { siteId: adapter.site, url: targetUrl },
      );
    }
  }
}
