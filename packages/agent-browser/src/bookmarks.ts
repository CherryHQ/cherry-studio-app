import type { BrowserBookmark, ChannelSessionStatus, SiteId, SiteTier } from './types';

export const DEFAULT_BROWSER_HOME_URL = 'https://www.xiaohongshu.com/explore';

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

export const SOCIAL_CHANNEL_DEFINITIONS: readonly SocialChannelDefinition[] = [
  {
    siteId: 'xiaohongshu',
    name: 'Xiaohongshu',
    domain: 'xiaohongshu.com',
    loginUrl: 'https://www.xiaohongshu.com/explore',
    creatorPortalUrl: 'https://creator.xiaohongshu.com/publish/publish',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'zhihu',
    name: 'Zhihu',
    domain: 'zhihu.com',
    loginUrl: 'https://www.zhihu.com/signin',
    creatorPortalUrl: 'https://www.zhihu.com/pin',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'bilibili',
    name: 'Bilibili',
    domain: 'bilibili.com',
    loginUrl: 'https://passport.bilibili.com/login',
    creatorPortalUrl: 'https://member.bilibili.com/platform/home',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'weibo',
    name: 'Weibo',
    domain: 'weibo.com',
    loginUrl: 'https://weibo.com/newlogin',
    creatorPortalUrl: 'https://weibo.com/',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'jike',
    name: 'Jike',
    domain: 'okjike.com',
    loginUrl: 'https://web.okjike.com/',
    creatorPortalUrl: 'https://web.okjike.com/',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'x',
    name: 'X (Twitter)',
    domain: 'x.com',
    loginUrl: 'https://x.com/i/flow/login',
    creatorPortalUrl: 'https://x.com/compose/post',
    tier: 'p0',
    supportsDraftPublish: true,
  },
  {
    siteId: 'wechat-mp',
    name: 'WeChat MP',
    domain: 'mp.weixin.qq.com',
    loginUrl: 'https://mp.weixin.qq.com/',
    creatorPortalUrl: 'https://mp.weixin.qq.com/',
    tier: 'p1',
    supportsDraftPublish: true,
  },
  {
    siteId: 'reddit',
    name: 'Reddit',
    domain: 'reddit.com',
    loginUrl: 'https://www.reddit.com/login/',
    tier: 'p1',
    supportsDraftPublish: false,
  },
  {
    siteId: 'v2ex',
    name: 'V2EX',
    domain: 'v2ex.com',
    loginUrl: 'https://www.v2ex.com/signin',
    tier: 'p1',
    supportsDraftPublish: false,
  },
  {
    siteId: 'douban',
    name: 'Douban',
    domain: 'douban.com',
    loginUrl: 'https://accounts.douban.com/passport/login',
    tier: 'p1',
    supportsDraftPublish: false,
  },
  {
    siteId: 'youtube',
    name: 'YouTube',
    domain: 'youtube.com',
    loginUrl: 'https://accounts.google.com/',
    creatorPortalUrl: 'https://studio.youtube.com/',
    tier: 'p1',
    supportsDraftPublish: false,
  },
];

export function createInitialChannelStatuses(): ChannelSessionStatus[] {
  return SOCIAL_CHANNEL_DEFINITIONS.map((def) => ({
    ...def,
    state: 'unknown',
  }));
}
