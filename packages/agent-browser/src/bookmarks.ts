import { createDefaultSiteAdapters } from './adapters/registry';
import type { BrowserBookmark, ChannelSessionStatus, SiteId, SiteTier } from './types';

export const BROWSER_START_PAGE_URL = 'about:blank';
export const DEFAULT_BROWSER_HOME_URL = 'https://www.xiaohongshu.com/explore';

/** Ordered 8-portal Quick-Dial IDs displayed in the 4x2 mobile Browser Start Page grid. */
export const QUICK_DIAL_BOOKMARK_IDS = [
  'creator-xhs',
  'social-zhihu',
  'social-bilibili',
  'creator-x',
  'social-reddit',
  'social-youtube',
  'social-weibo',
  'social-douban',
] as const;

export function isBrowserStartPageUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return !trimmed || trimmed === BROWSER_START_PAGE_URL;
}

export function formatBrowserHostname(url: string): string {
  if (isBrowserStartPageUrl(url)) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return url.trim();
  }
}

export const DEFAULT_BROWSER_BOOKMARKS: readonly BrowserBookmark[] = [
  {
    id: 'creator-xhs',
    title: 'Xiaohongshu Creator',
    url: 'https://creator.xiaohongshu.com/publish/publish',
    category: 'creator',
    siteId: 'xiaohongshu',
    preferredUaMode: 'desktop',
  },
  {
    id: 'creator-wechat-mp',
    title: 'WeChat MP',
    url: 'https://mp.weixin.qq.com/',
    category: 'creator',
    siteId: 'wechat-mp',
    preferredUaMode: 'desktop',
  },
  {
    id: 'creator-bilibili',
    title: 'Bilibili Member',
    url: 'https://member.bilibili.com/platform/home',
    category: 'creator',
    siteId: 'bilibili',
    preferredUaMode: 'desktop',
  },
  {
    id: 'creator-zhihu',
    title: 'Zhihu Creator',
    url: 'https://www.zhihu.com/pin',
    category: 'creator',
    siteId: 'zhihu',
    preferredUaMode: 'desktop',
  },
  {
    id: 'creator-x',
    title: 'X Composer',
    url: 'https://x.com/compose/post',
    category: 'creator',
    siteId: 'x',
    preferredUaMode: 'desktop',
  },
  {
    id: 'social-xhs',
    title: 'Xiaohongshu',
    url: 'https://www.xiaohongshu.com/explore',
    category: 'social',
    siteId: 'xiaohongshu',
  },
  {
    id: 'social-zhihu',
    title: 'Zhihu Hot',
    url: 'https://www.zhihu.com/hot',
    category: 'social',
    siteId: 'zhihu',
  },
  {
    id: 'social-bilibili',
    title: 'Bilibili',
    url: 'https://www.bilibili.com/v/popular/all',
    category: 'social',
    siteId: 'bilibili',
  },
  {
    id: 'social-weibo',
    title: 'Weibo',
    url: 'https://weibo.com/',
    category: 'social',
    siteId: 'weibo',
  },
  {
    id: 'social-jike',
    title: 'Jike Web',
    url: 'https://web.okjike.com/',
    category: 'social',
    siteId: 'jike',
    preferredUaMode: 'desktop',
  },
  {
    id: 'social-reddit',
    title: 'Reddit',
    url: 'https://www.reddit.com/',
    category: 'social',
    siteId: 'reddit',
  },
  {
    id: 'social-v2ex',
    title: 'V2EX',
    url: 'https://www.v2ex.com/?tab=hot',
    category: 'social',
    siteId: 'v2ex',
  },
  {
    id: 'social-douban',
    title: 'Douban',
    url: 'https://www.douban.com/',
    category: 'social',
    siteId: 'douban',
  },
  {
    id: 'social-youtube',
    title: 'YouTube',
    url: 'https://www.youtube.com/',
    category: 'social',
    siteId: 'youtube',
  },
];

export type SocialChannelDefinition = {
  siteId: SiteId;
  name: string;
  domain: string;
  loginUrl: string;
  creatorPortalUrl?: string;
  tier: SiteTier;
  supportsDraftPublish: boolean;
};

/** Derived directly from the default site adapter registry so channel metadata has one owner. */
export const SOCIAL_CHANNEL_DEFINITIONS: readonly SocialChannelDefinition[] =
  createDefaultSiteAdapters().map((adapter) => ({
    siteId: adapter.site,
    name: adapter.name,
    domain: adapter.domains[0],
    loginUrl: adapter.loginUrl,
    ...(adapter.creatorPortalUrl ? { creatorPortalUrl: adapter.creatorPortalUrl } : {}),
    tier: adapter.tier,
    supportsDraftPublish: adapter.supportsDraftPublish,
  }));

export function createInitialChannelStatuses(): ChannelSessionStatus[] {
  return SOCIAL_CHANNEL_DEFINITIONS.map((def) => ({
    ...def,
    state: 'unknown',
  }));
}
