import { createDefaultSiteAdapterRegistry } from '../adapters/registry';
import { BrowserActionError } from '../types';
import { routeWebFetch, shouldEscalateTier1Outcome } from '../webLookupRouter';

describe('3-tier webLookupRouter', () => {
  const registry = createDefaultSiteAdapterRegistry();

  it('escalates empty extraction by code without treating arbitrary diagnostics as retry cues', () => {
    expect(
      shouldEscalateTier1Outcome({
        ok: false,
        errorCode: 'extraction_empty',
        errorMessage: 'No text',
      }),
    ).toBe(true);
    expect(
      shouldEscalateTier1Outcome({
        ok: false,
        errorCode: 'page_unsupported_url',
        errorMessage: 'blocked',
      }),
    ).toBe(false);
  });

  it('falls back on URL-only posts even when a title and comments are available', async () => {
    const url = 'https://x.com/user/status/123';
    const result = await routeWebFetch([url], {
      fetchTier1Http: jest.fn(),
      adapterEngine: {
        isBridgeReady: () => true,
        matchUrl: (link) => registry.matchUrl(link),
        run: async () => ({
          site: 'x',
          id: '123',
          url,
          title: 'Title',
          content: url,
          tags: [],
          mediaUrls: [url],
          comments: [{ id: '1', author: 'A', content: 'Reply' }],
          extractedAt: '',
        }),
      },
      browserBridge: {
        isReady: () => true,
        extractReadablePage: async () => ({ url, finalUrl: url, title: 'Post', content: 'Body' }),
      },
    });
    expect(result.documents).toEqual([
      expect.objectContaining({ tier: 'tier3_webview', content: 'Body' }),
    ]);
  });

  it('serves ordinary readable pages via Tier 1 fast HTTP without touching WebView', async () => {
    const extractReadablePage = jest.fn();
    const result = await routeWebFetch(['https://example.com/docs/intro'], {
      fetchTier1Http: async (url) => ({
        ok: true,
        document: {
          url,
          title: 'Intro Docs',
          content: 'This is a full readable documentation article returned quickly over HTTP.',
        },
      }),
      browserBridge: {
        isReady: () => true,
        extractReadablePage,
      },
    });

    expect(result.failures).toEqual([]);
    expect(result.handoffs).toEqual([]);
    expect(result.documents).toEqual([
      expect.objectContaining({
        url: 'https://example.com/docs/intro',
        title: 'Intro Docs',
        tier: 'tier1_http',
      }),
    ]);
    expect(extractReadablePage).not.toHaveBeenCalled();
  });

  it('routes matched social URLs through Tier 2 Site Adapter when bridge is ready', async () => {
    const fetchTier1Http = jest.fn();
    const run = jest.fn(async () => ({
      site: 'xiaohongshu' as const,
      id: 'note-1',
      url: 'https://www.xiaohongshu.com/explore/note-1',
      title: 'Coffee Gear Review',
      content: 'Used this grinder for 6 months.',
      author: { name: 'Barista' },
      tags: ['coffee'],
      mediaUrls: [],
      comments: [{ id: 'c1', author: 'Reader', content: 'Very helpful!' }],
      extractedAt: '2026-12-17T00:00:00.000Z',
    }));

    const result = await routeWebFetch(['https://www.xiaohongshu.com/explore/note-1'], {
      fetchTier1Http,
      adapterEngine: {
        isBridgeReady: () => true,
        matchUrl: (url) => registry.matchUrl(url),
        run,
      },
      browserBridge: {
        isReady: () => true,
        extractReadablePage: jest.fn(),
      },
    });

    expect(fetchTier1Http).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith(
      'xiaohongshu',
      'read_post',
      { url: 'https://www.xiaohongshu.com/explore/note-1', includeComments: true },
      undefined,
    );
    expect(result.documents[0]).toMatchObject({
      tier: 'tier2_site_adapter',
      siteId: 'xiaohongshu',
      title: 'Coffee Gear Review',
    });
    expect(result.documents[0].content).toContain('Top Comments:');
  });

  it('escalates Tier 1 HTTP 403 / JS-shell pages to Tier 3 general persistent WebView', async () => {
    expect(
      shouldEscalateTier1Outcome({
        ok: true,
        document: {
          url: 'https://spa.example.com',
          title: 'App',
          content: 'Please enable JavaScript',
        },
      }),
    ).toBe(true);

    const extractReadablePage = jest.fn(async (url: string) => ({
      url,
      finalUrl: url,
      title: 'Rendered SPA Page',
      content: 'Full rendered article content extracted from persistent WebView.',
    }));

    const result = await routeWebFetch(['https://spa.example.com/post'], {
      fetchTier1Http: async () => ({
        ok: false,
        httpStatus: 403,
        errorMessage: 'HTTP 403 Forbidden',
      }),
      browserBridge: {
        isReady: () => true,
        extractReadablePage,
      },
    });

    expect(extractReadablePage).toHaveBeenCalledTimes(1);
    expect(result.failures).toEqual([]);
    expect(result.documents[0]).toMatchObject({
      tier: 'tier3_webview',
      title: 'Rendered SPA Page',
    });
  });

  it('surfaces login_required / captcha_required handoffs instead of retrying or bypassing', async () => {
    const result = await routeWebFetch(['https://www.xiaohongshu.com/explore/private-1'], {
      fetchTier1Http: jest.fn(),
      adapterEngine: {
        isBridgeReady: () => true,
        matchUrl: (url) => registry.matchUrl(url),
        run: async () => {
          throw new BrowserActionError('captcha_required', 'Verification challenge detected', {
            siteId: 'xiaohongshu',
            url: 'https://www.xiaohongshu.com/explore/private-1',
          });
        },
      },
      browserBridge: {
        isReady: () => true,
        extractReadablePage: jest.fn(),
      },
    });

    expect(result.documents).toEqual([]);
    expect(result.handoffs).toEqual([
      {
        reason: 'captcha_required',
        siteId: 'xiaohongshu',
        url: 'https://www.xiaohongshu.com/explore/private-1',
        message: 'Verification challenge detected',
        requiresUserTakeover: true,
      },
    ]);
    expect(result.failures[0].code).toBe('captcha_required');
  });
});
