import {
  type BrowserHandoffDescriptor,
  type BrowserPageBridge,
  isBrowserActionError,
  type SiteAdapter,
  type SiteId,
  type SocialPost,
  type SocialReadPostInput,
  toHandoffDescriptor,
} from './types';

export type WebLookupTier = 'tier1_http' | 'tier2_site_adapter' | 'tier3_webview';

export type RoutedWebDocument = {
  url: string;
  title: string;
  content: string;
  truncated?: boolean;
  tier: WebLookupTier;
  siteId?: SiteId;
};

export type RoutedWebFailure = {
  url: string;
  message: string;
  tier: WebLookupTier;
  code?: string;
  handoff?: BrowserHandoffDescriptor;
};

export type Tier1FetchOutcome = {
  ok: boolean;
  document?: { url: string; title: string; content: string; truncated?: boolean };
  errorMessage?: string;
  httpStatus?: number;
  shouldEscalate?: boolean;
};

export type WebLookupAdapterEngine = {
  isBridgeReady(): boolean;
  matchUrl(url: string): Pick<SiteAdapter, 'site' | 'supportedCommands'> | undefined;
  run(
    site: SiteId,
    command: 'read_post',
    input: SocialReadPostInput,
    signal?: AbortSignal,
  ): Promise<SocialPost>;
};

export type WebLookupRouterDeps = {
  fetchTier1Http(url: string, signal?: AbortSignal): Promise<Tier1FetchOutcome>;
  adapterEngine?: WebLookupAdapterEngine;
  browserBridge?: Pick<BrowserPageBridge, 'isReady' | 'extractReadablePage'>;
};

export type RoutedWebFetchResult = {
  documents: RoutedWebDocument[];
  failures: RoutedWebFailure[];
  handoffs: BrowserHandoffDescriptor[];
};

const LOGIN_OR_JS_SHELL_RE =
  /enable javascript|javascript is required|请先登录|登录后查看|扫码登录|verify you are human|captcha|access denied|just a moment|cloudflare/i;

export function shouldEscalateTier1Outcome(outcome: Tier1FetchOutcome): boolean {
  if (outcome.shouldEscalate === true) return true;
  if (!outcome.ok) {
    if (outcome.httpStatus && [401, 403, 412, 429, 451].includes(outcome.httpStatus)) {
      return true;
    }
    if (
      outcome.errorMessage &&
      /empty extraction|403|401|412|javascript|login|captcha|blocked/i.test(outcome.errorMessage)
    ) {
      return true;
    }
    return false;
  }
  const content = outcome.document?.content.trim() ?? '';
  if (content.length < 40) return true;
  if (content.length < 500 && LOGIN_OR_JS_SHELL_RE.test(content)) return true;
  return false;
}

export function formatSocialPostAsDocument(post: SocialPost): {
  url: string;
  title: string;
  content: string;
} {
  const sections: string[] = [];
  if (post.author?.name) {
    sections.push(`Author: ${post.author.name}`);
  }
  if (post.publishedAt) {
    sections.push(`Published: ${post.publishedAt}`);
  }
  if (post.content) {
    sections.push(post.content);
  }
  if (post.tags.length > 0) {
    sections.push(`Tags: ${post.tags.map((tag) => `#${tag}`).join(' ')}`);
  }
  if (post.comments.length > 0) {
    const formattedComments = post.comments
      .slice(0, 12)
      .map((comment) => `- ${comment.author}: ${comment.content}`)
      .join('\n');
    sections.push(`Top Comments:\n${formattedComments}`);
  }
  return {
    url: post.url,
    title: post.title || post.url,
    content: sections.join('\n\n').trim() || post.title || post.url,
  };
}

/**
 * 3-Tier `webLookup` router:
 * - Tier 1: Fast HTTP (`WebSearchService.fetchUrls`)
 * - Tier 2: In-page Site Adapter (`SiteAdapterEngine` for supported social/login-walled URLs)
 * - Tier 3: General persistent WebView extraction fallback, surfacing login/CAPTCHA handoffs
 */
export async function routeWebFetch(
  urls: readonly string[],
  deps: WebLookupRouterDeps,
  signal?: AbortSignal,
): Promise<RoutedWebFetchResult> {
  const documents: RoutedWebDocument[] = [];
  const failures: RoutedWebFailure[] = [];
  const handoffs: BrowserHandoffDescriptor[] = [];

  for (const url of urls) {
    if (signal?.aborted) {
      throw signal.reason ?? new Error('Aborted');
    }

    const matchedAdapter = deps.adapterEngine?.matchUrl(url);
    const canRunAdapter = Boolean(
      matchedAdapter &&
      matchedAdapter.supportedCommands.includes('read_post') &&
      deps.adapterEngine?.isBridgeReady(),
    );

    // Known social domains prefer Tier 2 directly when the persistent browser bridge is ready.
    if (canRunAdapter && matchedAdapter && deps.adapterEngine) {
      try {
        const post = await deps.adapterEngine.run(
          matchedAdapter.site,
          'read_post',
          { url, includeComments: true },
          signal,
        );
        const formatted = formatSocialPostAsDocument(post);
        documents.push({
          ...formatted,
          tier: 'tier2_site_adapter',
          siteId: matchedAdapter.site,
        });
        continue;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (isBrowserActionError(error)) {
          const handoff = toHandoffDescriptor(error);
          if (handoff) {
            handoffs.push(handoff);
            failures.push({
              url,
              message: error.message,
              tier: 'tier2_site_adapter',
              code: error.code,
              handoff,
            });
            continue;
          }
        }
        // Fall through to Tier 3 general persistent WebView if the structured adapter missed.
      }
    } else {
      // Tier 1: Fast HTTP lookup first for general web pages (or when browser bridge is unmounted).
      const tier1 = await deps.fetchTier1Http(url, signal);
      if (tier1.ok && tier1.document && !shouldEscalateTier1Outcome(tier1)) {
        documents.push({
          ...tier1.document,
          tier: 'tier1_http',
        });
        continue;
      }

      if (!shouldEscalateTier1Outcome(tier1) || !deps.browserBridge?.isReady()) {
        if (tier1.ok && tier1.document) {
          documents.push({
            ...tier1.document,
            tier: 'tier1_http',
          });
        } else {
          failures.push({
            url,
            message: tier1.errorMessage ?? 'Tier 1 HTTP fetch failed and browser fallback is idle.',
            tier: 'tier1_http',
          });
        }
        continue;
      }
    }

    // Tier 3: General persistent WebView fallback for SPAs / login-protected pages.
    if (deps.browserBridge?.isReady()) {
      try {
        const extracted = await deps.browserBridge.extractReadablePage(
          url,
          { userAgentMode: 'auto' },
          signal,
        );
        documents.push({
          url: extracted.finalUrl || extracted.url,
          title: extracted.title,
          content: extracted.content,
          ...(extracted.truncated ? { truncated: true } : {}),
          tier: 'tier3_webview',
          ...(matchedAdapter ? { siteId: matchedAdapter.site } : {}),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (isBrowserActionError(error)) {
          const handoff = toHandoffDescriptor(error);
          if (handoff) {
            handoffs.push(handoff);
            failures.push({
              url,
              message: error.message,
              tier: 'tier3_webview',
              code: error.code,
              handoff,
            });
            continue;
          }
          failures.push({
            url,
            message: error.message,
            tier: 'tier3_webview',
            code: error.code,
          });
          continue;
        }
        failures.push({
          url,
          message: error instanceof Error ? error.message : String(error),
          tier: 'tier3_webview',
        });
      }
    } else {
      failures.push({
        url,
        message: 'Persistent Agent Browser is unavailable for fallback extraction.',
        tier: 'tier3_webview',
        code: 'bridge_unavailable',
      });
    }
  }

  return { documents, failures, handoffs };
}
