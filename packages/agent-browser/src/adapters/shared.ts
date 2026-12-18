import { isDraftEditorUrl, validateSocialPost } from '../publishGate';
import {
  BrowserActionError,
  DRAFT_WARNING_CODES,
  PUBLISH_CONFIRMATION_STATUS,
  type DraftWarningCode,
  type SiteAdapter,
  type SiteCommand,
  type SiteCommandInputMap,
  type SiteCommandOutputMap,
  type SiteId,
  type SiteScriptPlan,
  type SiteTier,
  type SocialComment,
  type SocialDraftPayload,
  type SocialDraftPreparationResult,
  type SocialFeedItem,
  type SocialMetrics,
  type SocialPost,
  type SocialSearchResult,
  type SocialTrendingItem,
  type SocialTrendingResult,
} from '../types';
import { extractHostname, hostMatchesPattern } from '../uaPolicy';

/**
 * Shared in-page JS helper block injected at the top of adapter scripts.
 * - Detects login walls, CAPTCHAs, and risk-control pages (never bypasses them).
 * - Fills inputs / contenteditable editors via input/change events ONLY (never submits or publishes).
 * - Never reads or leaks `document.cookie`.
 */
export const IN_PAGE_ADAPTER_HELPERS = `
  var __clean = function(value) {
    return String(value == null ? '' : value).replace(/\\s+/g, ' ').trim();
  };
  var __absUrl = function(href) {
    try {
      return new URL(String(href || ''), location.href).toString();
    } catch (_e) {
      return String(location.href || '');
    }
  };
  var __num = function(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    var text = __clean(value).replace(/,/g, '');
    if (!text) return undefined;
    var m = text.match(/([0-9]+(?:\\.[0-9]+)?)\\s*(万|w|k|m)?/i);
    if (!m) return undefined;
    var base = Number(m[1]);
    if (!Number.isFinite(base)) return undefined;
    var unit = (m[2] || '').toLowerCase();
    if (unit === '万' || unit === 'w') return Math.round(base * 10000);
    if (unit === 'k') return Math.round(base * 1000);
    if (unit === 'm') return Math.round(base * 1000000);
    return Math.round(base);
  };
  var __detectGate = function(extraLoginSelectors) {
    var href = String(location.href || '');
    var title = __clean(document.title);
    var text = __clean(document.body ? document.body.innerText : '').slice(0, 1600);
    var sample = title + ' ' + text;
    if (/recaptcha|hcaptcha|turnstile|geetest|captcha|滑块验证|人机验证|安全验证|拖动滑块|verify you are human|please verify/i.test(sample)) {
      return { __cherryGateError: 'captcha_required', message: 'CAPTCHA or human verification required on this page.' };
    }
    if (/访问受限|请求过于频繁|账号异常|安全风控|操作频繁|rate limit|temporarily restricted|access denied/i.test(sample) && text.length < 700) {
      return { __cherryGateError: 'risk_control_blocked', message: 'Site risk-control or rate-limit challenge detected.' };
    }
    var loginPath = /\\/(login|signin|passport|auth|i\\/flow\\/login)\\b/i.test(href);
    var loginModal = extraLoginSelectors ? Boolean(document.querySelector(extraLoginSelectors)) : false;
    var hasPassword = Boolean(document.querySelector('input[type="password"]'));
    if ((loginPath || loginModal || hasPassword) && text.length < 900) {
      return { __cherryGateError: 'login_required', message: 'Sign-in required in Agent Browser to access this page.' };
    }
    return null;
  };
  var __editorUrl = location.href;
  var __fillEditable = function(selectorList, value) {
    if (!value || location.href !== __editorUrl) return false;
    for (var i = 0; i < selectorList.length; i++) {
      var el = document.querySelector(selectorList[i]);
      if (!el || el.disabled || el.readOnly || !el.getClientRects().length) continue;
      if (el.value || (el.isContentEditable && __clean(el.textContent))) return false;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, value);
        } else {
          el.value = value;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
        el.focus();
        el.textContent = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
    }
    return false;
  };
`;

export function buildDraftFillScript(options: {
  siteLabel: string;
  loginSelectors?: string;
  titleSelectors?: readonly string[];
  bodySelectors: readonly string[];
  tagSelectors?: readonly string[];
  payload: SocialDraftPayload;
}): string {
  const safeTitle = JSON.stringify(options.payload.title ?? '');
  const safeBody = JSON.stringify(options.payload.body);
  const formattedTags = (options.payload.tags ?? [])
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))
    .join(' ');
  const safeTags = JSON.stringify(formattedTags);
  const safeMediaCount = options.payload.mediaUris?.length ?? 0;
  const safeTitleSelectors = JSON.stringify(options.titleSelectors ?? []);
  const safeBodySelectors = JSON.stringify(options.bodySelectors);
  const safeTagSelectors = JSON.stringify(options.tagSelectors ?? []);
  const safeLogin = JSON.stringify(options.loginSelectors ?? '');

  return `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate(${safeLogin});
  if (gate) return gate;
  var filled = [];
  var warnings = [];
  var titleText = ${safeTitle};
  var bodyText = ${safeBody};
  var tagText = ${safeTags};
  if (titleText && __fillEditable(${safeTitleSelectors}, titleText)) {
    filled.push('title');
  } else if (titleText && ${safeTitleSelectors}.length > 0) {
    warnings.push('title_missing');
  }
  var bodyToFill = tagText && ${safeTagSelectors}.length === 0 ? (bodyText + '\\n\\n' + tagText).trim() : bodyText;
  if (__fillEditable(${safeBodySelectors}, bodyToFill)) {
    filled.push('body');
    if (tagText && ${safeTagSelectors}.length === 0) filled.push('tags');
  } else {
    warnings.push('body_missing');
  }
  if (tagText && ${safeTagSelectors}.length > 0) {
    if (__fillEditable(${safeTagSelectors}, tagText)) {
      filled.push('tags');
    } else {
      warnings.push('tags_missing');
    }
  }
  if (${safeMediaCount} > 0) {
    warnings.push('attach_media');
  }
  return {
    editorTitle: __clean(document.title) || ${JSON.stringify(`${options.siteLabel} Draft Editor`)},
    filledFields: filled,
    draftSaved: false,
    warnings: warnings,
    notes: 'Review the editor and publish manually only if ready.'
  };
`;
}

export function buildDomLinkListScript(options: {
  selector: string;
  limit: number;
  kind: 'search' | 'trending';
  idPrefix: string;
  idExpr?: string;
  snippetSelector?: string;
  linkSelector?: string;
  dedupeByUrl?: boolean;
  filterNeedle?: string;
}): string {
  const safeSel = JSON.stringify(options.selector);
  const safeLinkSel = JSON.stringify(options.linkSelector ?? '');
  const safeSnippetSel = JSON.stringify(options.snippetSelector ?? '');
  const safePrefix = JSON.stringify(options.idPrefix);
  const safeNeedle = JSON.stringify((options.filterNeedle ?? '').toLowerCase());
  const idCode = options.idExpr ?? `(${safePrefix} + '-' + (i + 1))`;
  const pushExpr =
    options.kind === 'trending'
      ? `{ rank: items.length + 1, title: title, url: url }`
      : `{ id: ${idCode}, url: url, title: title, snippet: snippet }`;
  return `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var seen = {};
  var needle = ${safeNeedle};
  var nodes = document.querySelectorAll(${safeSel});
  for (var i = 0; i < nodes.length && items.length < ${options.limit}; i++) {
    var row = nodes[i];
    var link = ${safeLinkSel} ? row.querySelector(${safeLinkSel}) : row;
    if (!link) continue;
    var url = __absUrl(link.getAttribute('href'));
    if (${options.dedupeByUrl ? 'true' : 'false'} && seen[url]) continue;
    var title = __clean(link.textContent);
    if (!title) continue;
    if (needle && title.toLowerCase().indexOf(needle) === -1) continue;
    seen[url] = true;
    var snippet = ${safeSnippetSel} ? __clean((row.querySelector(${safeSnippetSel}) || {}).textContent).slice(0, 280) : title;
    items.push(${pushExpr});
  }
  return { url: location.href, items: items };
`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  const s = asString(value);
  return s || undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function normalizeMetrics(value: unknown): SocialMetrics | undefined {
  const rec = asRecord(value);
  const keys = ['likes', 'comments', 'shares', 'views', 'collects'] as const;
  const metrics: SocialMetrics = {};
  let hasAny = false;
  for (const key of keys) {
    const parsed = asOptionalNumber(rec[key]);
    if (parsed !== undefined) {
      metrics[key] = parsed;
      hasAny = true;
    }
  }
  return hasAny ? metrics : undefined;
}

function normalizeComments(value: unknown): SocialComment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    const rec = asRecord(entry);
    const content = asString(rec.content);
    if (!content) return [];
    const likes = asOptionalNumber(rec.likes);
    const publishedAt = asOptionalString(rec.publishedAt);
    return [
      {
        id: asString(rec.id) || `comment-${index + 1}`,
        author: asString(rec.author) || 'anonymous',
        content,
        ...(likes !== undefined ? { likes } : {}),
        ...(publishedAt ? { publishedAt } : {}),
      },
    ];
  });
}

function normalizeFeedItems(site: SiteId, value: unknown, fallbackUrl: string): SocialFeedItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    const rec = asRecord(entry);
    const title = asString(rec.title);
    const snippet = asString(rec.snippet);
    const url = asString(rec.url) || fallbackUrl;
    if (!title && !snippet) return [];
    const author = asOptionalString(rec.author);
    const publishedAt = asOptionalString(rec.publishedAt);
    const metrics = normalizeMetrics(rec.metrics);
    const tags = asStringArray(rec.tags);
    return [
      {
        site,
        id: asString(rec.id) || `${site}-${index + 1}`,
        url,
        title: title || snippet.slice(0, 80),
        snippet: snippet || title,
        ...(author ? { author } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        ...(metrics ? { metrics } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      },
    ];
  });
}

function normalizeTrendingItems(
  site: SiteId,
  value: unknown,
  fallbackUrl: string,
): SocialTrendingItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    const rec = asRecord(entry);
    const title = asString(rec.title);
    if (!title) return [];
    const rank = asOptionalNumber(rec.rank) ?? index + 1;
    const heat = asOptionalString(rec.heat);
    const snippet = asOptionalString(rec.snippet);
    return [
      {
        site,
        rank,
        title,
        url: asString(rec.url) || fallbackUrl,
        ...(heat ? { heat } : {}),
        ...(snippet ? { snippet } : {}),
      },
    ];
  });
}

export type SiteAdapterDefinition = {
  site: SiteId;
  name: string;
  tier: SiteTier;
  domains: readonly string[];
  loginUrl: string;
  creatorPortalUrl?: string;
  draftEditorUrls?: readonly string[];
  supportedCommands: readonly SiteCommand[];
  buildSearch?: (input: SiteCommandInputMap['search']) => SiteScriptPlan;
  buildReadPost?: (input: SiteCommandInputMap['read_post']) => SiteScriptPlan;
  buildTrending?: (input: SiteCommandInputMap['trending']) => SiteScriptPlan;
  buildPreparePublish?: (input: SiteCommandInputMap['prepare_publish']) => SiteScriptPlan;
};

export function createSiteAdapter(definition: SiteAdapterDefinition): SiteAdapter {
  const supportsDraftPublish = definition.supportedCommands.includes('prepare_publish');
  const draftEditorUrls =
    definition.draftEditorUrls ??
    (supportsDraftPublish && definition.creatorPortalUrl ? [definition.creatorPortalUrl] : []);
  const builders: {
    [K in SiteCommand]?: (input: SiteCommandInputMap[K]) => SiteScriptPlan;
  } = {
    search: definition.buildSearch,
    read_post: definition.buildReadPost,
    trending: definition.buildTrending,
    prepare_publish: definition.buildPreparePublish,
  };
  const matchesSiteUrl = (url: string): boolean => {
    const host = extractHostname(url);
    return Boolean(host && definition.domains.some((domain) => hostMatchesPattern(host, domain)));
  };

  return {
    site: definition.site,
    name: definition.name,
    tier: definition.tier,
    domains: definition.domains,
    loginUrl: definition.loginUrl,
    creatorPortalUrl: definition.creatorPortalUrl,
    draftEditorUrls,
    supportedCommands: definition.supportedCommands,
    supportsDraftPublish,
    matchUrl: matchesSiteUrl,
    buildCommand(command, input) {
      const builder = builders[command] as ((arg: typeof input) => SiteScriptPlan) | undefined;
      if (!definition.supportedCommands.includes(command) || !builder) {
        throw new BrowserActionError(
          'command_unsupported',
          `Adapter ${definition.site} does not support command "${command}".`,
          { siteId: definition.site },
        );
      }
      const plan = builder(input);
      if (command !== 'prepare_publish') return plan;
      if (
        !matchesSiteUrl(plan.targetUrl) ||
        !draftEditorUrls.some((url) => isDraftEditorUrl(plan.targetUrl, url))
      ) {
        throw new BrowserActionError('navigation_blocked', 'Unrecognized draft editor URL.', {
          siteId: definition.site,
          url: plan.targetUrl,
        });
      }
      // Check the page again inside the WebView in case a navigation won the native dispatch race.
      return {
        ...plan,
        script: `if (location.href !== ${JSON.stringify(new URL(plan.targetUrl).href)}) return { __cherryGateError: 'navigation_blocked' };\n${plan.script}`,
      };
    },
    normalizeResult<TCommand extends SiteCommand>(
      command: TCommand,
      raw: unknown,
      finalUrl: string,
      input: SiteCommandInputMap[TCommand],
    ): SiteCommandOutputMap[TCommand] {
      const rec = asRecord(raw);
      const extractedAt = new Date().toISOString();

      switch (command) {
        case 'search': {
          const searchInput = input as SiteCommandInputMap['search'];
          const result: SocialSearchResult = {
            site: definition.site,
            query: searchInput.query.trim(),
            url: asString(rec.url) || finalUrl,
            items: normalizeFeedItems(definition.site, rec.items, finalUrl).slice(
              0,
              searchInput.limit ?? 15,
            ),
            extractedAt,
          };
          return result as SiteCommandOutputMap[TCommand];
        }
        case 'read_post': {
          const readInput = input as SiteCommandInputMap['read_post'];
          const authorRec = asRecord(rec.author);
          const authorName =
            typeof rec.author === 'string' ? rec.author.trim() : asString(authorRec.name);
          const metrics = normalizeMetrics(rec.metrics);
          const publishedAt = asOptionalString(rec.publishedAt);
          const transcript = asOptionalString(rec.transcript);
          const post: SocialPost = {
            site: definition.site,
            id: asString(rec.id),
            url: finalUrl || readInput.url,
            title: asString(rec.title) || asString(rec.content).slice(0, 80),
            content: asString(rec.content),
            ...(authorName
              ? {
                  author: {
                    name: authorName,
                    ...(asOptionalString(authorRec.handle)
                      ? { handle: asOptionalString(authorRec.handle) }
                      : {}),
                    ...(asOptionalString(authorRec.profileUrl)
                      ? { profileUrl: asOptionalString(authorRec.profileUrl) }
                      : {}),
                  },
                }
              : {}),
            ...(publishedAt ? { publishedAt } : {}),
            tags: asStringArray(rec.tags),
            mediaUrls: asStringArray(rec.mediaUrls),
            ...(metrics ? { metrics } : {}),
            comments:
              readInput.includeComments === false
                ? []
                : normalizeComments(rec.comments).slice(0, readInput.maxComments ?? 20),
            ...(transcript ? { transcript } : {}),
            extractedAt,
          };
          return validateSocialPost(post) as SiteCommandOutputMap[TCommand];
        }
        case 'trending': {
          const trendingInput = input as SiteCommandInputMap['trending'];
          const result: SocialTrendingResult = {
            site: definition.site,
            url: asString(rec.url) || finalUrl,
            items: normalizeTrendingItems(definition.site, rec.items, finalUrl).slice(
              0,
              trendingInput.limit ?? 20,
            ),
            extractedAt,
          };
          return result as SiteCommandOutputMap[TCommand];
        }
        case 'prepare_publish': {
          if (!draftEditorUrls.some((url) => isDraftEditorUrl(finalUrl, url))) {
            throw new BrowserActionError(
              'navigation_blocked',
              'Unexpected draft editor destination.',
              {
                siteId: definition.site,
                url: finalUrl,
              },
            );
          }
          const result: SocialDraftPreparationResult = {
            status: PUBLISH_CONFIRMATION_STATUS,
            site: definition.site,
            handoffUrl: finalUrl,
            editorTitle: asString(rec.editorTitle) || `${definition.name} Draft`,
            filledFields: asStringArray(rec.filledFields),
            draftSaved: rec.draftSaved === true,
            autoPublished: false,
            requiresUserConfirmation: true,
            warnings: asStringArray(rec.warnings).filter((code): code is DraftWarningCode =>
              DRAFT_WARNING_CODES.some((warning) => warning === code),
            ),
            ...(asOptionalString(rec.notes) ? { notes: asOptionalString(rec.notes) } : {}),
          };
          return result as SiteCommandOutputMap[TCommand];
        }
      }
    },
  };
}
