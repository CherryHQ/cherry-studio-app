import {
  BrowserActionError,
  PUBLISH_CONFIRMATION_STATUS,
  type SiteId,
  type SocialDraftPreparationResult,
  type SocialPost,
  type SocialSearchResult,
  type SocialTrendingResult,
} from './types';

/**
 * Static safety patterns forbidding any in-page publish script from programmatically
 * clicking or submitting a public publish/send/post button.
 */
const FORBIDDEN_PUBLISH_SCRIPT_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  {
    name: 'programmatic_form_submit',
    pattern: /\.submit\s*\(/i,
  },
  {
    name: 'request_submit',
    pattern: /\.requestSubmit\s*\(/i,
  },
  {
    name: 'publish_button_click',
    pattern:
      /(?:publish|submit|tweetButton|postButton|sendBtn|发布|发表|发送)[^\n;]{0,120}\.click\s*\(/i,
  },
  {
    name: 'click_on_publish_selector',
    pattern:
      /querySelector(?:All)?\s*\([^)]*(?:publish|submit|tweetButton|send|发布|发表)[^)]*\)[^\n;]{0,80}\.click\s*\(/i,
  },
  {
    name: 'synthetic_click_dispatch',
    pattern: /dispatchEvent\s*\(\s*new\s+(?:Mouse|Pointer)Event\s*\(\s*['"]click['"]/i,
  },
];

/**
 * Hard Publish Safety Invariant (Script Gate):
 * Publish/compose adapter scripts MUST ONLY fill form/editor fields or save local drafts
 * and MUST NEVER click final public Publish/Send controls.
 */
export function assertDraftOnlyScript(site: SiteId, script: string): void {
  for (const { name, pattern } of FORBIDDEN_PUBLISH_SCRIPT_PATTERNS) {
    if (pattern.test(script)) {
      throw new BrowserActionError(
        'publish_gate_violation',
        `Draft-only publish gate rejected script for ${site} (${name}).`,
        { siteId: site },
      );
    }
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      !parsed.username &&
      !parsed.password &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    );
  } catch {
    return false;
  }
}

export function isDraftEditorUrl(url: string, expectedUrl: string): boolean {
  try {
    const current = new URL(url);
    return (
      current.protocol === 'https:' &&
      !current.username &&
      !current.password &&
      current.href === new URL(expectedUrl).href
    );
  } catch {
    return false;
  }
}

/**
 * Hard Publish Safety Invariant (Result Gate):
 * Every `prepare_publish` result MUST return `awaiting_user_publish_confirmation`,
 * `autoPublished: false`, `requiresUserConfirmation: true`, and a valid HTTPS `handoffUrl`.
 */
export function assertPublishGateCompliance(
  result: SocialDraftPreparationResult,
): SocialDraftPreparationResult {
  if (result.status !== PUBLISH_CONFIRMATION_STATUS) {
    throw new BrowserActionError(
      'publish_gate_violation',
      `Invalid publish preparation status: expected ${PUBLISH_CONFIRMATION_STATUS}.`,
      { siteId: result.site, url: result.handoffUrl },
    );
  }
  if (result.autoPublished !== false || result.requiresUserConfirmation !== true) {
    throw new BrowserActionError(
      'publish_gate_violation',
      'Publish preparation MUST never auto-publish and MUST require user confirmation.',
      { siteId: result.site, url: result.handoffUrl },
    );
  }
  if (!isHttpUrl(result.handoffUrl) || new URL(result.handoffUrl).protocol !== 'https:') {
    throw new BrowserActionError(
      'publish_gate_violation',
      'Publish preparation MUST include a valid HTTPS handoffUrl for user preview.',
      { siteId: result.site },
    );
  }
  return result;
}

export function validateSocialPost(post: SocialPost): SocialPost {
  const content = post.content.trim();
  const pageUrl = isHttpUrl(post.url) ? new URL(post.url).href : undefined;
  const mediaUrls = post.mediaUrls.filter((url) => isHttpUrl(url) && new URL(url).href !== pageUrl);
  const hasText =
    content.length > 0 && content !== post.url && !/^(?:https?:\/\/\S+\s*)+$/i.test(content);
  if (!post.id.trim() || !pageUrl || (!hasText && mediaUrls.length === 0)) {
    throw new BrowserActionError(
      'script_error',
      `Adapter returned malformed post payload for ${post.site}.`,
      { siteId: post.site, url: post.url },
    );
  }
  return {
    ...post,
    title: post.title.trim(),
    content: hasText ? content : '',
    tags: post.tags.filter((tag) => tag.trim().length > 0),
    mediaUrls,
    comments: post.comments.filter((comment) => comment.content.trim().length > 0),
  };
}

export function validateSocialSearchResult(result: SocialSearchResult): SocialSearchResult {
  if (!result.query.trim() || !isHttpUrl(result.url)) {
    throw new BrowserActionError(
      'script_error',
      `Adapter returned malformed search payload for ${result.site}.`,
      { siteId: result.site, url: result.url },
    );
  }
  return {
    ...result,
    items: result.items.filter((item) => item.title.trim().length > 0 && isHttpUrl(item.url)),
  };
}

export function validateSocialTrendingResult(result: SocialTrendingResult): SocialTrendingResult {
  if (!isHttpUrl(result.url)) {
    throw new BrowserActionError(
      'script_error',
      `Adapter returned malformed trending payload for ${result.site}.`,
      { siteId: result.site, url: result.url },
    );
  }
  return {
    ...result,
    items: result.items
      .filter((item) => item.title.trim().length > 0 && isHttpUrl(item.url))
      .map((item, index) => ({ ...item, rank: item.rank > 0 ? item.rank : index + 1 })),
  };
}
