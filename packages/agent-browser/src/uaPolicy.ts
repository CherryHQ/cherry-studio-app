import type { BrowserPlatform, EffectiveUserAgentKind, SiteId, UserAgentMode } from './types';

export type DomainUaRule = {
  /** Exact hostname or suffix matched as `host === pattern || host.endsWith('.' + pattern)`. */
  host: string;
  kind: EffectiveUserAgentKind;
  isCreatorPortal: boolean;
  siteId?: SiteId;
  reason: string;
};

export type ResolvedUserAgentPolicy = {
  requestedMode: UserAgentMode;
  effectiveKind: EffectiveUserAgentKind;
  userAgent: string;
  hostname: string | null;
  isCreatorPortal: boolean;
  matchedRule: DomainUaRule | null;
};

export const DESKTOP_USER_AGENTS: Readonly<Record<BrowserPlatform, string>> = {
  ios: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  web: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
};

export const MOBILE_USER_AGENTS: Readonly<Record<BrowserPlatform, string>> = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
  web: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
};

/**
 * Domain User-Agent policy table.
 * Creator portals and desktop-first web apps automatically receive Desktop UA under `auto` mode
 * so compose editors, drafts, and authenticated web APIs render without forced app-download gates.
 */
export const DOMAIN_UA_POLICY_RULES: readonly DomainUaRule[] = [
  {
    host: 'creator.xiaohongshu.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'xiaohongshu',
    reason: 'Xiaohongshu creator studio requires a desktop browser surface',
  },
  {
    host: 'mp.weixin.qq.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'wechat-mp',
    reason: 'WeChat Official Account backend requires a desktop browser surface',
  },
  {
    host: 'member.bilibili.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'bilibili',
    reason: 'Bilibili creator center requires a desktop browser surface',
  },
  {
    host: 't.bilibili.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'bilibili',
    reason: 'Bilibili dynamic composer works reliably in desktop layout',
  },
  {
    host: 'zhuanlan.zhihu.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'zhihu',
    reason: 'Zhihu article/column editor requires desktop UA',
  },
  {
    host: 'weibo.com',
    kind: 'desktop',
    isCreatorPortal: false,
    siteId: 'weibo',
    reason: 'Weibo web feed and compose box avoid app-redirect interstitials on desktop UA',
  },
  {
    host: 'web.okjike.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'jike',
    reason: 'Jike Web is a desktop web application',
  },
  {
    host: 'x.com',
    kind: 'desktop',
    isCreatorPortal: false,
    siteId: 'x',
    reason: 'X web composer and thread views keep full controls in desktop layout',
  },
  {
    host: 'twitter.com',
    kind: 'desktop',
    isCreatorPortal: false,
    siteId: 'x',
    reason: 'Legacy Twitter domain redirects to X desktop web',
  },
  {
    host: 'studio.youtube.com',
    kind: 'desktop',
    isCreatorPortal: true,
    siteId: 'youtube',
    reason: 'YouTube Studio requires a desktop browser surface',
  },
];

export function extractHostname(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.username ||
      parsed.password ||
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    )
      return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const normalizedHost = hostname.toLowerCase();
  const normalizedPattern = pattern.toLowerCase();
  return normalizedHost === normalizedPattern || normalizedHost.endsWith(`.${normalizedPattern}`);
}

export function matchDomainUaRule(url: string): DomainUaRule | null {
  const hostname = extractHostname(url);
  if (!hostname) return null;
  // Most-specific host rule wins (longest pattern first).
  let best: DomainUaRule | null = null;
  for (const rule of DOMAIN_UA_POLICY_RULES) {
    if (!hostMatchesPattern(hostname, rule.host)) continue;
    if (!best || rule.host.length > best.host.length) {
      best = rule;
    }
  }
  return best;
}

export function resolveUserAgentPolicy(
  url: string,
  mode: UserAgentMode = 'auto',
  platform: BrowserPlatform = 'ios',
): ResolvedUserAgentPolicy {
  const hostname = extractHostname(url);
  const matchedRule = matchDomainUaRule(url);
  const effectiveKind: EffectiveUserAgentKind =
    mode === 'auto' ? (matchedRule?.kind ?? 'mobile') : mode;
  const userAgent =
    effectiveKind === 'desktop' ? DESKTOP_USER_AGENTS[platform] : MOBILE_USER_AGENTS[platform];

  return {
    requestedMode: mode,
    effectiveKind,
    userAgent,
    hostname,
    isCreatorPortal: matchedRule?.isCreatorPortal ?? false,
    matchedRule,
  };
}
