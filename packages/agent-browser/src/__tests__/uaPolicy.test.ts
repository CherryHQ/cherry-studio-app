import { DESKTOP_USER_AGENTS, MOBILE_USER_AGENTS, resolveUserAgentPolicy } from '../uaPolicy';

describe('uaPolicy', () => {
  it.each([
    ['https://creator.xiaohongshu.com/publish/publish', 'xiaohongshu', true],
    ['https://mp.weixin.qq.com/cgi-bin/appmsg', 'wechat-mp', true],
    ['https://member.bilibili.com/platform/home', 'bilibili', true],
    ['https://zhuanlan.zhihu.com/write', 'zhihu', true],
    ['https://web.okjike.com/', 'jike', true],
    ['https://studio.youtube.com/channel/123', 'youtube', true],
    ['https://sub.creator.xiaohongshu.com/draft', 'xiaohongshu', true],
    ['https://weibo.com/123456', 'weibo', false],
    ['https://x.com/compose/post', 'x', false],
  ])(
    'automatically selects Desktop UA for %s in auto mode',
    (url, expectedSite, isCreatorPortal) => {
      const policy = resolveUserAgentPolicy(url, 'auto', 'ios');
      expect(policy.effectiveKind).toBe('desktop');
      expect(policy.userAgent).toBe(DESKTOP_USER_AGENTS.ios);
      expect(policy.isCreatorPortal).toBe(isCreatorPortal);
      expect(policy.matchedRule?.siteId).toBe(expectedSite);
    },
  );

  it('defaults to Mobile UA for ordinary mobile-friendly web pages', () => {
    const policy = resolveUserAgentPolicy('https://example.com/blog/post', 'auto', 'android');
    expect(policy.effectiveKind).toBe('mobile');
    expect(policy.userAgent).toBe(MOBILE_USER_AGENTS.android);
    expect(policy.isCreatorPortal).toBe(false);
    expect(policy.matchedRule).toBeNull();
  });

  it('honors manual mobile or desktop overrides over domain rules', () => {
    const forcedMobile = resolveUserAgentPolicy(
      'https://creator.xiaohongshu.com/publish/publish',
      'mobile',
      'ios',
    );
    expect(forcedMobile.effectiveKind).toBe('mobile');
    expect(forcedMobile.userAgent).toBe(MOBILE_USER_AGENTS.ios);
    expect(forcedMobile.isCreatorPortal).toBe(true);

    const forcedDesktop = resolveUserAgentPolicy('https://example.com/', 'desktop', 'android');
    expect(forcedDesktop.effectiveKind).toBe('desktop');
    expect(forcedDesktop.userAgent).toBe(DESKTOP_USER_AGENTS.android);
  });
});
