import { Script } from 'node:vm';

import { createDefaultSiteAdapterRegistry, SiteAdapterEngine } from '../adapters/registry';
import { buildDraftReplayScript } from '../bridgeProtocol';
import { assertDraftOnlyScript, assertPublishGateCompliance } from '../publishGate';
import {
  BrowserActionError,
  type BrowserPageBridge,
  P0_SITE_IDS,
  P1_SITE_IDS,
  PUBLISH_CONFIRMATION_STATUS,
  SUPPORTED_SITE_IDS,
  toHandoffDescriptor,
} from '../types';

function createMockBridge(
  handler: BrowserPageBridge['executeInPage'],
  ready = true,
): BrowserPageBridge {
  return {
    isReady: () => ready,
    executeInPage: handler,
    extractReadablePage: jest.fn(),
    clearDomainSession: jest.fn(),
  };
}

function runPageScript(script: string, url: string, rows: unknown[] = [], state = {}) {
  return new Script(`(function() { ${script}\n})()`).runInNewContext({
    URL,
    location: new URL(url),
    window: { __INITIAL_STATE__: state },
    document: { querySelector: () => null, querySelectorAll: () => rows },
  });
}

describe('SiteAdapterRegistry & Hard Publish Safety Invariant', () => {
  const registry = createDefaultSiteAdapterRegistry();

  it('registers all 6 P0 and 5 P1 site adapters with URL matching', () => {
    expect(
      registry
        .list()
        .map((adapter) => adapter.site)
        .sort(),
    ).toEqual([...SUPPORTED_SITE_IDS].sort());
    for (const site of P0_SITE_IDS) {
      const adapter = registry.get(site);
      expect(adapter?.tier).toBe('p0');
      expect(adapter?.supportsDraftPublish).toBe(true);
    }
    for (const site of P1_SITE_IDS) {
      expect(registry.get(site)?.tier).toBe('p1');
    }

    expect(registry.matchUrl('https://www.xiaohongshu.com/explore/abc')?.site).toBe('xiaohongshu');
    expect(registry.matchUrl('https://www.zhihu.com/question/12345')?.site).toBe('zhihu');
    expect(registry.matchUrl('https://www.bilibili.com/video/BV1xx411c7mD')?.site).toBe('bilibili');
    expect(registry.matchUrl('https://weibo.com/123/abc')?.site).toBe('weibo');
    expect(registry.matchUrl('https://web.okjike.com/originalPost/1')?.site).toBe('jike');
    expect(registry.matchUrl('https://x.com/user/status/123')?.site).toBe('x');
    expect(registry.matchUrl('https://mp.weixin.qq.com/s/abcdef')?.site).toBe('wechat-mp');
    expect(registry.matchUrl('https://www.reddit.com/r/programming/comments/1/a')?.site).toBe(
      'reddit',
    );
    expect(registry.matchUrl('https://www.v2ex.com/t/999999')?.site).toBe('v2ex');
    expect(registry.matchUrl('https://www.douban.com/group/topic/123')?.site).toBe('douban');
    expect(registry.matchUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.site).toBe('youtube');
  });

  it('passes static draft-only safety audit and avoids document.cookie across every adapter script', () => {
    for (const adapter of registry.list()) {
      for (const command of adapter.supportedCommands) {
        const plan =
          command === 'search'
            ? adapter.buildCommand('search', { query: 'test query', limit: 5 })
            : command === 'read_post'
              ? adapter.buildCommand('read_post', { url: adapter.loginUrl, includeComments: true })
              : command === 'trending'
                ? adapter.buildCommand('trending', { limit: 10 })
                : adapter.buildCommand('prepare_publish', {
                    site: adapter.site,
                    title: 'Draft title',
                    body: 'Draft body text',
                    tags: ['ai', 'mobile'],
                  });

        expect(plan.script).not.toMatch(/document\.cookie/i);
        if (command === 'prepare_publish') {
          expect(plan.requiresVisibleSurface).toBe(true);
          expect(() => assertDraftOnlyScript(adapter.site, plan.script)).not.toThrow();
        }
      }
    }
  });

  it('rejects any publish script that attempts to click Publish/Send or call form.submit()', () => {
    expect(() =>
      assertDraftOnlyScript('xiaohongshu', 'document.querySelector(".publish-btn").click();'),
    ).toThrow(BrowserActionError);

    expect(() =>
      assertDraftOnlyScript('x', 'document.querySelector("[data-testid=tweetButton]").click();'),
    ).toThrow(BrowserActionError);

    expect(() =>
      assertDraftOnlyScript('weibo', 'document.querySelector("form").submit();'),
    ).toThrow(BrowserActionError);

    expect(() =>
      assertDraftOnlyScript(
        'zhihu',
        'btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));',
      ),
    ).toThrow(BrowserActionError);
  });

  it('enforces awaiting_user_publish_confirmation and autoPublished: false in engine.run()', async () => {
    const bridge = createMockBridge(async (request) => ({
      ok: true,
      finalUrl: request.url,
      title: 'Xiaohongshu Creator',
      data: {
        editorTitle: 'Xiaohongshu Creator',
        filledFields: ['title', 'body', 'tags'],
        draftSaved: false,
        warnings: [],
        notes: 'Ready for manual review.',
      },
    }));

    const engine = new SiteAdapterEngine(bridge, {
      queueOptions: { sleep: async () => {} },
    });

    const result = await engine.run('xiaohongshu', 'prepare_publish', {
      site: 'xiaohongshu',
      title: '测试笔记',
      body: '正文内容',
      tags: ['测评'],
    });

    expect(result.status).toBe(PUBLISH_CONFIRMATION_STATUS);
    expect(result.autoPublished).toBe(false);
    expect(result.requiresUserConfirmation).toBe(true);
    expect(result.handoffUrl).toBe('https://creator.xiaohongshu.com/publish/publish');
    expect(result.filledFields).toEqual(['title', 'body', 'tags']);

    expect(() =>
      assertPublishGateCompliance({
        ...result,
        autoPublished: true as unknown as false,
      }),
    ).toThrow(BrowserActionError);
  });

  it('normalizes structured search, read_post (including Bilibili/YouTube subtitles), and trending payloads', async () => {
    const bridge = createMockBridge(async (request) => {
      if (request.url.includes('bilibili.com/video')) {
        return {
          ok: true,
          finalUrl: request.url,
          title: 'Demo Video',
          data: {
            id: 'BV1xx411c7mD',
            url: request.url,
            title: 'Demo Video',
            content: 'Video description\n\n[Subtitles]\nHello world transcript',
            transcript: 'Hello world transcript',
            author: { name: 'CreatorA' },
            tags: ['tech'],
            mediaUrls: ['https://i0.hdslb.com/cover.jpg'],
            metrics: { views: 12000, likes: 800 },
            comments: [{ id: 'c1', author: 'Viewer', content: 'Great review!' }],
          },
        };
      }
      return {
        ok: true,
        finalUrl: request.url,
        title: 'Zhihu Hot',
        data: {
          url: request.url,
          items: [
            {
              rank: 1,
              title: 'Hot Topic 1',
              url: 'https://www.zhihu.com/question/1',
              heat: '1200 万热度',
            },
          ],
        },
      };
    });

    const engine = new SiteAdapterEngine(bridge, { queueOptions: { sleep: async () => {} } });
    const post = await engine.run('bilibili', 'read_post', {
      url: 'https://www.bilibili.com/video/BV1xx411c7mD',
    });
    expect(post.id).toBe('BV1xx411c7mD');
    expect(post.transcript).toBe('Hello world transcript');
    expect(post.comments).toHaveLength(1);

    const trending = await engine.run('zhihu', 'trending', { limit: 5 });
    expect(trending.items).toHaveLength(1);
    expect(trending.items[0].rank).toBe(1);
  });

  it('maps login_required and captcha_required errors to user takeover handoff descriptors', () => {
    const loginErr = new BrowserActionError('login_required', 'Sign in needed', {
      siteId: 'xiaohongshu',
      url: 'https://www.xiaohongshu.com/explore',
    });
    expect(loginErr.requiresUserTakeover).toBe(true);
    expect(toHandoffDescriptor(loginErr)).toEqual({
      reason: 'login_required',
      siteId: 'xiaohongshu',
      url: 'https://www.xiaohongshu.com/explore',
      message: 'Sign in needed',
      requiresUserTakeover: true,
    });

    const captchaErr = new BrowserActionError('captcha_required', 'Verify human', {
      siteId: 'weibo',
      url: 'https://weibo.com/',
    });
    expect(toHandoffDescriptor(captchaErr)?.reason).toBe('captcha_required');
  });

  it('rejects cross-site targetUrl on prepare_publish and validates draft replay scripts', async () => {
    const bridge = createMockBridge(async () => ({
      ok: true,
      finalUrl: 'https://creator.xiaohongshu.com/publish/publish',
      title: 'Creator',
      data: {},
    }));
    const engine = new SiteAdapterEngine(bridge, { queueOptions: { sleep: async () => {} } });

    await expect(
      engine.run('xiaohongshu', 'prepare_publish', {
        site: 'xiaohongshu',
        body: 'Draft text',
        targetUrl: 'https://evil.example.com/phish',
      }),
    ).rejects.toMatchObject({ code: 'navigation_blocked' });

    expect(() =>
      engine.buildDraftFillPlan({
        site: 'xiaohongshu',
        body: 'Draft text',
        targetUrl: 'https://unrelated.example/editor',
      }),
    ).toThrow(BrowserActionError);

    const plan = engine.buildDraftFillPlan({
      site: 'xiaohongshu',
      title: 'Safe draft',
      body: 'Valid body',
      targetUrl: 'https://creator.xiaohongshu.com/publish/publish',
    });
    const replayScript = buildDraftReplayScript('xiaohongshu', plan.script, 'draft-id');
    expect(replayScript).toContain('async function()');
    expect(() => assertDraftOnlyScript('xiaohongshu', replayScript)).not.toThrow();
    for (const url of [
      'http://creator.xiaohongshu.com/publish/publish',
      'https://creator.xiaohongshu.com/login',
      'https://www.xiaohongshu.com/publish/publish',
    ]) {
      expect(() =>
        engine.buildDraftFillPlan({ site: 'xiaohongshu', body: 'Draft', targetUrl: url }),
      ).toThrow(BrowserActionError);
      expect(runPageScript(plan.script, url)).toMatchObject({
        __cherryGateError: 'navigation_blocked',
      });
    }
    expect(runPageScript(plan.script, plan.targetUrl)).toMatchObject({
      warnings: ['title_missing', 'body_missing'],
    });
  });

  it('selects only the requested note and status and fails on missing IDs', () => {
    const noteUrl = 'https://www.xiaohongshu.com/explore/target';
    const note = registry
      .get('xiaohongshu')!
      .buildCommand('read_post', { url: noteUrl, includeComments: false });
    const noteDetailMap = {
      first: { note: { noteId: 'first', desc: 'wrong' } },
      target: { note: { noteId: 'target', desc: 'right' } },
    };
    expect(runPageScript(note.script, noteUrl, [], { note: { noteDetailMap } })).toMatchObject({
      id: 'target',
      content: 'right',
    });
    expect(
      runPageScript(note.script, noteUrl, [], {
        note: { noteDetailMap: { first: noteDetailMap.first } },
      }),
    ).toMatchObject({ __cherryGateError: 'script_error' });

    const url = 'https://x.com/user/status/12';
    const post = registry.get('x')!.buildCommand('read_post', { url, includeComments: false });
    const tweets = ['123', '12'].map((id) => ({
      querySelector(selector: string): unknown {
        return selector.includes('time')
          ? { closest: () => ({ pathname: '/user/status/' + id, closest: () => this }) }
          : { textContent: id };
      },
      querySelectorAll: () => [],
    }));
    expect(runPageScript(post.script, url, tweets)).toMatchObject({ id: '12', content: '12' });
    expect(runPageScript(post.script, url, tweets.slice(0, 1))).toMatchObject({
      __cherryGateError: 'script_error',
    });
  });

  it('accepts media-only notes but rejects the page URL as media', () => {
    const url = 'https://www.xiaohongshu.com/explore/target';
    const adapter = registry.get('xiaohongshu')!;
    const normalize = (mediaUrl: string) =>
      adapter.normalizeResult('read_post', { id: 'target', mediaUrls: [mediaUrl] }, url, { url });
    expect(() => normalize(url)).toThrow(BrowserActionError);
    const image = 'https://img.example.com/photo.jpg';
    expect(normalize(image)).toMatchObject({ content: '', mediaUrls: [image] });
  });

  it('filters V2EX hot links before applying the result limit', () => {
    const plan = registry.get('v2ex')!.buildCommand('search', { query: 'match', limit: 1 });
    const links = ['other', 'Match'].map((textContent, i) => ({
      textContent,
      getAttribute: () => '/t/' + i,
    }));
    expect(runPageScript(plan.script, plan.targetUrl, links)).toMatchObject({
      items: [{ title: 'Match' }],
    });
  });
});
