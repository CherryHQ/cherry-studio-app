import { BrowserActionError, PUBLISH_CONFIRMATION_STATUS } from '@cherrystudio/agent-browser';

import { assertPortableToolSchema } from '../../runtimeToolSchema';
import {
  BROWSER_OPEN_FOR_LOGIN_TOOL_NAME,
  createSocialBrowserTools,
  SOCIAL_PREPARE_PUBLISH_TOOL_NAME,
  SOCIAL_READ_POST_TOOL_NAME,
  SOCIAL_SEARCH_TOOL_NAME,
  SOCIAL_TRENDING_TOOL_NAME,
  type SocialBrowserToolDependencies,
} from '../socialBrowserTools';

function createMockDeps(
  overrides: Partial<SocialBrowserToolDependencies> = {},
): SocialBrowserToolDependencies {
  return {
    searchSocial: jest.fn(async (site, { query }) => ({
      site,
      query,
      url: 'https://www.zhihu.com/search?q=test',
      items: [
        {
          site,
          id: '1',
          url: 'https://www.zhihu.com/question/1',
          title: 'Real user answer',
          snippet: 'Detailed experience',
        },
      ],
      extractedAt: '2026-12-17T00:00:00.000Z',
    })),
    readSocialPost: jest.fn(async ({ url, site }) => ({
      site: site ?? 'zhihu',
      id: '1',
      url,
      title: 'Question title',
      content: 'Answer body',
      tags: [],
      mediaUrls: [],
      comments: [],
      extractedAt: '2026-12-17T00:00:00.000Z',
    })),
    getSocialTrending: jest.fn(async (site) => ({
      site,
      url: 'https://www.zhihu.com/hot',
      items: [{ site, rank: 1, title: 'Top topic', url: 'https://www.zhihu.com/question/1' }],
      extractedAt: '2026-12-17T00:00:00.000Z',
    })),
    prepareSocialPublish: jest.fn(async (payload) => ({
      status: PUBLISH_CONFIRMATION_STATUS,
      site: payload.site,
      handoffUrl: 'https://creator.xiaohongshu.com/publish/publish',
      editorTitle: 'Xiaohongshu Creator',
      filledFields: ['title', 'body'],
      draftSaved: false,
      autoPublished: false,
      requiresUserConfirmation: true,
      warnings: [],
      notes: 'Review and tap Publish manually.',
    })),
    openForLogin: jest.fn((input) => ({
      id: 'takeover-1',
      reason: input.reason ?? 'login_required',
      siteId: input.site,
      url: input.url ?? 'https://www.xiaohongshu.com/explore',
      title: input.title ?? 'Xiaohongshu',
      message: input.message ?? 'Sign in to continue.',
      createdAt: 1,
    })),
    ...overrides,
  };
}

describe('createSocialBrowserTools', () => {
  const signal = new AbortController().signal;

  it('exposes all 5 portable schemas with ask + non-autoApprovalEligible on social_prepare_publish', () => {
    const tools = createSocialBrowserTools(createMockDeps());
    expect(tools.map((tool) => tool.providerName)).toEqual([
      SOCIAL_SEARCH_TOOL_NAME,
      SOCIAL_READ_POST_TOOL_NAME,
      SOCIAL_TRENDING_TOOL_NAME,
      SOCIAL_PREPARE_PUBLISH_TOOL_NAME,
      BROWSER_OPEN_FOR_LOGIN_TOOL_NAME,
    ]);
    for (const tool of tools) {
      expect(() => assertPortableToolSchema(tool.inputSchema, tool.providerName)).not.toThrow();
    }
    const publishTool = tools.find(
      (tool) => tool.providerName === SOCIAL_PREPARE_PUBLISH_TOOL_NAME,
    );
    expect(publishTool?.approval).toBe('ask');
    expect(publishTool?.autoApprovalEligible).toBe(false);
  });

  it('returns awaiting_user_publish_confirmation and autoPublished: false from social_prepare_publish', async () => {
    const tools = createSocialBrowserTools(createMockDeps());
    const publishTool = tools.find((t) => t.providerName === SOCIAL_PREPARE_PUBLISH_TOOL_NAME)!;
    const result = await publishTool.execute({
      input: { site: 'xiaohongshu', title: '标题', body: '正文内容', tags: ['好物'] },
      signal,
      toolCallId: 'call-1',
      turnId: 'turn-1',
    });

    expect(result.value).toMatchObject({
      status: PUBLISH_CONFIRMATION_STATUS,
      autoPublished: false,
      requiresUserConfirmation: true,
      handoff: {
        reason: 'publish_confirmation',
        siteId: 'xiaohongshu',
        requiresUserTakeover: true,
      },
    });
  });

  it('projects login_required and captcha_required errors as takeover_required handoffs', async () => {
    const tools = createSocialBrowserTools(
      createMockDeps({
        searchSocial: jest.fn(async () => {
          throw new BrowserActionError('captcha_required', 'Human verification required.', {
            siteId: 'xiaohongshu',
            url: 'https://www.xiaohongshu.com/search_result?keyword=camera',
          });
        }),
      }),
    );
    const searchTool = tools.find((t) => t.providerName === SOCIAL_SEARCH_TOOL_NAME)!;
    const result = await searchTool.execute({
      input: { site: 'xiaohongshu', query: 'camera' },
      signal,
      toolCallId: 'call-2',
      turnId: 'turn-1',
    });

    expect(result.failure).toBeUndefined();
    expect(result.value).toMatchObject({
      status: 'takeover_required',
      code: 'captcha_required',
      handoff: {
        reason: 'captcha_required',
        siteId: 'xiaohongshu',
        requiresUserTakeover: true,
      },
    });
  });
});
