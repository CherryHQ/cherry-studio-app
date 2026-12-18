import { BrowserActionError } from '@cherrystudio/agent-browser';

import {
  fetchWeb,
  isWebLookupError,
  WEB_BROWSER_HANDOFF_NOTE,
  type WebLookupBrowserPort,
  type WebLookupService,
  webLookupToolResult,
} from '../webLookup';

function createMockWebSearch(fetchImpl: WebLookupService['fetchUrls']): WebLookupService {
  return {
    fetchUrls: fetchImpl,
    searchKeywords: jest.fn(),
  };
}

describe('3-tier webLookup fetchWeb', () => {
  it('routes social URLs to Tier 2 Site Adapter when persistent browser bridge is ready', async () => {
    const fetchUrls = jest.fn();
    const readSocialPost = jest.fn(async () => ({
      site: 'xiaohongshu' as const,
      id: 'n1',
      url: 'https://www.xiaohongshu.com/explore/n1',
      title: 'Real Review',
      content: 'Detailed note body with experience.',
      tags: ['review'],
      mediaUrls: [],
      comments: [],
      extractedAt: '2026-12-17T00:00:00.000Z',
    }));
    const agentBrowser: WebLookupBrowserPort = {
      isBridgeReady: () => true,
      matchSocialUrl: (url) => (url.includes('xiaohongshu.com') ? 'xiaohongshu' : undefined),
      readSocialPost,
      extractReadablePage: jest.fn(),
    };

    const output = await fetchWeb(
      createMockWebSearch(fetchUrls),
      ['https://www.xiaohongshu.com/explore/n1'],
      undefined,
      { agentBrowser },
    );

    expect(isWebLookupError(output)).toBe(false);
    expect(fetchUrls).not.toHaveBeenCalled();
    expect(readSocialPost).toHaveBeenCalledTimes(1);
    if (!isWebLookupError(output)) {
      expect(output).toHaveLength(1);
      expect(output[0].title).toBe('Real Review');
      expect(output[0].content).toContain('Detailed note body');
    }
  });

  it('escalates Tier 1 HTTP 403 failures to Tier 3 general persistent WebView', async () => {
    const fetchUrls = jest.fn(async () => ({
      query: 'https://spa.example.com',
      providerId: 'jina' as const,
      capability: 'fetchUrls' as const,
      inputs: ['https://spa.example.com'],
      results: [],
      failures: [
        {
          input: 'https://spa.example.com',
          kind: 'http' as const,
          status: 403,
          message: 'HTTP 403 Forbidden',
        },
      ],
    }));
    const extractReadablePage = jest.fn(async (url: string) => ({
      url,
      finalUrl: url,
      title: 'Authenticated SPA',
      content: 'Readable page content rendered in persistent WebView.',
    }));
    const agentBrowser: WebLookupBrowserPort = {
      isBridgeReady: () => true,
      matchSocialUrl: () => undefined,
      readSocialPost: jest.fn(),
      extractReadablePage,
    };

    const output = await fetchWeb(
      createMockWebSearch(fetchUrls),
      ['https://spa.example.com'],
      undefined,
      { agentBrowser },
    );

    expect(isWebLookupError(output)).toBe(false);
    expect(extractReadablePage).toHaveBeenCalledTimes(1);
    if (!isWebLookupError(output)) {
      expect(output[0].title).toBe('Authenticated SPA');
    }
  });

  it('attaches structured handoffs and guidance note when login or CAPTCHA blocks WebView read', async () => {
    const agentBrowser: WebLookupBrowserPort = {
      isBridgeReady: () => true,
      matchSocialUrl: () => 'weibo',
      readSocialPost: jest.fn(async () => {
        throw new BrowserActionError('login_required', 'Sign in on Weibo to view this post.', {
          siteId: 'weibo',
          url: 'https://weibo.com/123/post',
        });
      }),
      extractReadablePage: jest.fn(),
    };

    const output = await fetchWeb(
      createMockWebSearch(jest.fn()),
      ['https://weibo.com/123/post'],
      undefined,
      { agentBrowser },
    );

    expect(isWebLookupError(output)).toBe(true);
    if (isWebLookupError(output)) {
      expect(output.handoffs).toEqual([
        {
          reason: 'login_required',
          siteId: 'weibo',
          url: 'https://weibo.com/123/post',
          message: 'Sign in on Weibo to view this post.',
          requiresUserTakeover: true,
        },
      ]);
      const toolResult = webLookupToolResult(output);
      expect(toolResult.value).toMatchObject({
        status: 'error',
        handoffs: output.handoffs,
      });
      expect((toolResult.value as { message: string }).message).toContain(WEB_BROWSER_HANDOFF_NOTE);
    }
  });
});
