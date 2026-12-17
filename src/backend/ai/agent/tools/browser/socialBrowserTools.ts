/**
 * Built-in Agent tools for the persistent-login Agent Browser & Social Site Adapter Engine.
 *
 * All publish/compose calls strictly obey the Hard Semi-Auto Publish Gate:
 * they fill or save drafts and return `awaiting_user_publish_confirmation` with
 * `autoPublished: false`, opening the User Preview & Takeover overlay.
 */

import {
  isBrowserActionError,
  PUBLISH_CONFIRMATION_STATUS,
  SUPPORTED_SITE_IDS,
  toHandoffDescriptor,
  type SiteId,
} from '@cherrystudio/agent-browser';
import * as z from 'zod';

import { isPublicWebUrl } from '@/backend/services/http';
import type { AgentBrowserModule } from '@/shared/contracts/agentBrowser';

import type { RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';

export const SOCIAL_SEARCH_TOOL_NAME = 'social_search';
export const SOCIAL_READ_POST_TOOL_NAME = 'social_read_post';
export const SOCIAL_TRENDING_TOOL_NAME = 'social_trending';
export const SOCIAL_PREPARE_PUBLISH_TOOL_NAME = 'social_prepare_publish';
export const BROWSER_OPEN_FOR_LOGIN_TOOL_NAME = 'browser_open_for_login';

export const SOCIAL_BROWSER_TOOL_NAMES: ReadonlySet<string> = new Set([
  SOCIAL_SEARCH_TOOL_NAME,
  SOCIAL_READ_POST_TOOL_NAME,
  SOCIAL_TRENDING_TOOL_NAME,
  SOCIAL_PREPARE_PUBLISH_TOOL_NAME,
  BROWSER_OPEN_FOR_LOGIN_TOOL_NAME,
]);

const SEARCHABLE_SITE_IDS = [
  'xiaohongshu',
  'zhihu',
  'bilibili',
  'weibo',
  'jike',
  'x',
  'reddit',
  'v2ex',
  'douban',
  'youtube',
] as const;

const PUBLISHABLE_SITE_IDS = [
  'xiaohongshu',
  'zhihu',
  'bilibili',
  'weibo',
  'jike',
  'x',
  'wechat-mp',
] as const;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return isPublicWebUrl(parsed);
  } catch {
    return false;
  }
}

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .refine(isHttpUrl, 'must be a public HTTP(S) URL');

export const socialSearchInputSchema = z.strictObject({
  site: z.enum(SEARCHABLE_SITE_IDS).describe('Target social platform to search.'),
  query: z.string().trim().min(1).max(200).describe('Focused search query.'),
  limit: z.number().int().min(1).max(25).optional().describe('Maximum results to return.'),
});

export const socialReadPostInputSchema = z.strictObject({
  url: httpUrlSchema.describe('Full HTTP(S) URL of the social post, video, thread, or article.'),
  site: z
    .enum(SUPPORTED_SITE_IDS)
    .optional()
    .describe('Optional platform override when the URL uses a short link.'),
  include_comments: z
    .boolean()
    .optional()
    .describe('Whether to extract top comments or replies (default true).'),
  max_comments: z.number().int().min(0).max(40).optional().describe('Maximum comments to extract.'),
});

export const socialTrendingInputSchema = z.strictObject({
  site: z.enum(SEARCHABLE_SITE_IDS).describe('Target platform for trending/hot feed.'),
  limit: z.number().int().min(1).max(30).optional().describe('Maximum trending items to return.'),
  category: z.string().trim().max(80).optional().describe('Optional feed category or channel.'),
});

export const socialPreparePublishInputSchema = z.strictObject({
  site: z
    .enum(PUBLISHABLE_SITE_IDS)
    .describe(
      'Creator platform for draft filling. Never auto-publishes; opens User Preview & Takeover.',
    ),
  title: z.string().trim().max(150).optional().describe('Post or article title when supported.'),
  body: z.string().trim().min(1).max(20_000).describe('Draft body copy to fill into the editor.'),
  tags: z
    .array(z.string().trim().min(1).max(60))
    .max(15)
    .optional()
    .describe('Optional hashtags or topics.'),
  media_uris: z
    .array(z.string().trim().min(1).max(500))
    .max(9)
    .optional()
    .describe('Optional local media references reminded for user attachment.'),
  target_url: httpUrlSchema.optional().describe('Optional creator editor URL override.'),
});

export const browserOpenForLoginInputSchema = z.strictObject({
  site: z
    .enum(SUPPORTED_SITE_IDS)
    .optional()
    .describe('Supported social platform whose login page should open.'),
  url: httpUrlSchema.optional().describe('Optional specific HTTP(S) URL to open.'),
  reason: z
    .enum(['login_required', 'captcha_required', 'risk_control_blocked'])
    .optional()
    .describe('Why manual browser takeover is requested.'),
  message: z
    .string()
    .trim()
    .max(400)
    .optional()
    .describe('Short guidance shown to the user inside the takeover banner.'),
});

export type SocialBrowserToolDependencies = Pick<
  AgentBrowserModule,
  'getSocialTrending' | 'openForLogin' | 'prepareSocialPublish' | 'readSocialPost' | 'searchSocial'
>;

function invalidToolInput(error: z.ZodError): RuntimeToolResult {
  const message = toolValidationError(error);
  return {
    value: { status: 'error', message, retryable: true },
    artifacts: [],
    failure: {
      scope: 'call',
      error: { code: 'invalid_tool_input', message, retryable: true, origin: 'tool' },
    },
  };
}

function browserErrorResult(
  error: unknown,
  fallbackSite?: SiteId,
  fallbackUrl?: string,
): RuntimeToolResult {
  if (isBrowserActionError(error)) {
    const handoff = toHandoffDescriptor(error);
    if (handoff) {
      return {
        value: {
          status: 'takeover_required',
          code: error.code,
          site: error.siteId ?? fallbackSite ?? null,
          url: handoff.url,
          handoff,
          message: `${error.message} Ask the user to complete sign-in or verification in Cherry's Agent Browser, then retry once they confirm. Never attempt to bypass verification.`,
        },
        artifacts: [],
      };
    }
    return {
      value: {
        status: 'error',
        code: error.code,
        site: error.siteId ?? fallbackSite ?? null,
        url: error.url ?? fallbackUrl ?? null,
        message: error.message,
        retryable: error.code === 'page_timeout' || error.code === 'bridge_unavailable',
      },
      artifacts: [],
      failure: {
        scope: 'call',
        error: {
          code: error.code,
          message: error.message,
          retryable: error.code === 'page_timeout',
          origin: 'tool',
        },
      },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    value: { status: 'error', message, retryable: false },
    artifacts: [],
    failure: {
      scope: 'call',
      error: { code: 'browser_tool_error', message, retryable: false, origin: 'tool' },
    },
  };
}

export function createSocialBrowserTools(deps: SocialBrowserToolDependencies): RuntimeTool[] {
  return [
    {
      ref: { source: 'builtin', capabilityId: SOCIAL_SEARCH_TOOL_NAME },
      providerName: SOCIAL_SEARCH_TOOL_NAME,
      displayName: 'Search social posts',
      description:
        'Search real user posts, notes, videos, and discussions on Xiaohongshu, Zhihu, Bilibili, Weibo, Jike, X, Reddit, V2EX, Douban, or YouTube using the user’s persistent-login Agent Browser. Respects per-site serial throttling and never bypasses CAPTCHAs or login walls.',
      inputSchema: toRuntimeInputSchema(socialSearchInputSchema),
      approval: 'auto',
      execute: async ({ input, signal }) => {
        const parsed = socialSearchInputSchema.safeParse(input);
        if (!parsed.success) return invalidToolInput(parsed.error);
        try {
          const result = await deps.searchSocial(
            parsed.data.site,
            { query: parsed.data.query, limit: parsed.data.limit },
            signal,
          );
          return {
            value: {
              status: 'ok',
              ...result,
            },
            artifacts: [],
          };
        } catch (error) {
          if (signal.aborted) throw error;
          return browserErrorResult(error, parsed.data.site);
        }
      },
    },
    {
      ref: { source: 'builtin', capabilityId: SOCIAL_READ_POST_TOOL_NAME },
      providerName: SOCIAL_READ_POST_TOOL_NAME,
      displayName: 'Read social post',
      description:
        'Read a specific social post, WeChat MP article, video (including Bilibili/YouTube subtitles or transcripts when present), or thread URL with top comments via the persistent-login Agent Browser.',
      inputSchema: toRuntimeInputSchema(socialReadPostInputSchema),
      approval: 'auto',
      execute: async ({ input, signal }) => {
        const parsed = socialReadPostInputSchema.safeParse(input);
        if (!parsed.success) return invalidToolInput(parsed.error);
        try {
          const post = await deps.readSocialPost(
            {
              url: parsed.data.url,
              site: parsed.data.site,
              includeComments: parsed.data.include_comments,
              maxComments: parsed.data.max_comments,
            },
            signal,
          );
          return {
            value: {
              status: 'ok',
              post,
            },
            artifacts: [],
          };
        } catch (error) {
          if (signal.aborted) throw error;
          return browserErrorResult(error, parsed.data.site, parsed.data.url);
        }
      },
    },
    {
      ref: { source: 'builtin', capabilityId: SOCIAL_TRENDING_TOOL_NAME },
      providerName: SOCIAL_TRENDING_TOOL_NAME,
      displayName: 'Read social trending',
      description:
        'Fetch trending / hot discussions or recommendations from Xiaohongshu, Zhihu, Bilibili, Weibo, Jike, X, Reddit, V2EX, Douban, or YouTube via the persistent-login Agent Browser.',
      inputSchema: toRuntimeInputSchema(socialTrendingInputSchema),
      approval: 'auto',
      execute: async ({ input, signal }) => {
        const parsed = socialTrendingInputSchema.safeParse(input);
        if (!parsed.success) return invalidToolInput(parsed.error);
        try {
          const trending = await deps.getSocialTrending(
            parsed.data.site,
            { limit: parsed.data.limit, category: parsed.data.category },
            signal,
          );
          return {
            value: {
              status: 'ok',
              ...trending,
            },
            artifacts: [],
          };
        } catch (error) {
          if (signal.aborted) throw error;
          return browserErrorResult(error, parsed.data.site);
        }
      },
    },
    {
      ref: { source: 'builtin', capabilityId: SOCIAL_PREPARE_PUBLISH_TOOL_NAME },
      providerName: SOCIAL_PREPARE_PUBLISH_TOOL_NAME,
      displayName: 'Prepare social draft',
      description:
        'Prepare a social post draft (title, body, tags) in the creator editor on Xiaohongshu, Zhihu, Bilibili, Weibo, Jike, X, or WeChat MP. HARD SAFETY GATE: this tool ONLY fills the editor or saves a draft and NEVER clicks public Publish/Send. It always opens the User Preview & Takeover overlay so the user personally reviews and confirms publishing.',
      inputSchema: toRuntimeInputSchema(socialPreparePublishInputSchema),
      approval: 'ask',
      autoApprovalEligible: false,
      execute: async ({ input, signal }) => {
        const parsed = socialPreparePublishInputSchema.safeParse(input);
        if (!parsed.success) return invalidToolInput(parsed.error);
        try {
          const prepared = await deps.prepareSocialPublish(
            {
              site: parsed.data.site,
              title: parsed.data.title,
              body: parsed.data.body,
              tags: parsed.data.tags,
              mediaUris: parsed.data.media_uris,
              targetUrl: parsed.data.target_url,
            },
            signal,
          );
          return {
            value: {
              ...prepared,
              filledFields: [...prepared.filledFields],
              warnings: [...prepared.warnings],
              status: PUBLISH_CONFIRMATION_STATUS,
              autoPublished: false,
              requiresUserConfirmation: true,
              handoff: {
                reason: 'publish_confirmation',
                ...(prepared.takeoverId ? { takeoverId: prepared.takeoverId } : {}),
                siteId: prepared.site,
                url: prepared.handoffUrl,
                title: prepared.editorTitle,
                message:
                  prepared.notes ??
                  'Draft ready in the creator editor. Review the preview and tap Publish manually if you wish to post.',
                requiresUserTakeover: true,
              },
            },
            artifacts: [],
          };
        } catch (error) {
          if (signal.aborted) throw error;
          return browserErrorResult(error, parsed.data.site, parsed.data.target_url);
        }
      },
    },
    {
      ref: { source: 'builtin', capabilityId: BROWSER_OPEN_FOR_LOGIN_TOOL_NAME },
      providerName: BROWSER_OPEN_FOR_LOGIN_TOOL_NAME,
      displayName: 'Open Agent Browser for login',
      description:
        'Open Cherry’s persistent-login Agent Browser takeover overlay to a social platform login page or specific URL so the user can manually sign in or complete a verification challenge.',
      inputSchema: toRuntimeInputSchema(browserOpenForLoginInputSchema),
      approval: 'auto',
      execute: async ({ input }) => {
        const parsed = browserOpenForLoginInputSchema.safeParse(input);
        if (!parsed.success) return invalidToolInput(parsed.error);
        let takeover: ReturnType<SocialBrowserToolDependencies['openForLogin']>;
        try {
          takeover = deps.openForLogin({
            site: parsed.data.site,
            url: parsed.data.url,
            reason: parsed.data.reason,
            message: parsed.data.message,
          });
        } catch (error) {
          return browserErrorResult(error, parsed.data.site, parsed.data.url);
        }
        return {
          value: {
            status: 'takeover_opened',
            takeoverId: takeover.id,
            site: takeover.siteId ?? null,
            url: takeover.url,
            reason: takeover.reason,
            handoff: {
              takeoverId: takeover.id,
              reason: takeover.reason,
              ...(takeover.siteId ? { siteId: takeover.siteId } : {}),
              url: takeover.url,
              title: takeover.title,
              message: takeover.message,
              requiresUserTakeover: true,
            },
            message:
              'Opened Cherry Agent Browser for user login/verification. Wait for the user to confirm completion before retrying authenticated reads.',
          },
          artifacts: [],
        };
      },
    },
  ];
}
