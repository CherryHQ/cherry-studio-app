import * as z from 'zod';

import { browserAction, type BrowserRuntime } from '@/backend/services/browser';
import { BUILT_IN_TOOL_CATALOG } from '@/shared/data/builtInTools/catalog';

import {
  createCallErrorToolResult,
  type RuntimeTool,
  type RuntimeToolCall,
  type RuntimeToolResult,
} from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';

export const BROWSER_GUIDANCE_KEY = 'browser:guidance';
const liveGuidance =
  'Continue on the open page via browser_use. Use tool_search for other deferred actions if needed.';
const loginGuidance = `## Control returned
The user returned the browser after a sign-in prompt. Check the new page. Only the sign-in step was manual. Continue remaining actions via browser_use. Earlier planned actions may not have run. Never ask for credentials. Elements: [ref, role, label, URL?].`;
const handbackGuidance = `## Control returned
Manual interaction is OVER. Respond to the user's post-return request now, using the latest screen. No transfer announcement or waiting. Elements: [ref, role, label, URL?]. Only for further interaction use browser_use (load via tool_search if absent).`;

export type BrowserAccess = Pick<
  BrowserRuntime,
  'isAvailable' | 'checkOpenAccess' | 'open' | 'use' | 'capture' | 'activity'
>;

const handover = z
  .literal('handover')
  .optional()
  .describe('For user control. Waits for the user to finish and returns their final view.');
const open = z.strictObject({
  url: z.string().trim().max(4096).describe('Public HTTPS without secrets.'),
  purpose: z.string().trim().min(1).max(160).describe('Site action in the user’s language.'),
  scroll: z.enum(['up', 'down']).optional().describe('One screen, only if requested.'),
  next: handover,
});
const usePage = z.strictObject({ command: browserAction, next: handover });
const capture = z.strictObject({ purpose: z.string().trim().min(1).max(160) });

function failure(message: string) {
  return createCallErrorToolResult({
    code: 'browser_unavailable',
    message,
    retryable: false,
    origin: 'tool',
  });
}

/** Only the compact receipt belongs in the transcript. Page content is untrusted model input. */
export function createBrowserTools(
  browser: BrowserAccess,
  sessionId: string,
  acceptsImages: boolean,
): RuntimeTool[] {
  function tool<T>(
    name: 'browser_open' | 'browser_use' | 'browser_capture',
    displayName: string,
    description: string,
    schema: z.ZodType<T>,
    run: (
      input: T,
      scope: Pick<RuntimeToolCall, 'signal' | 'turnId'> & { sessionId: string },
    ) => Promise<RuntimeToolResult>,
  ): RuntimeTool {
    return {
      ref: { source: 'builtin', capabilityId: name },
      providerName: name,
      displayName,
      description,
      inputSchema: toRuntimeInputSchema(schema),
      approval: BUILT_IN_TOOL_CATALOG[name].defaultApproval,
      autoApprovalEligible: BUILT_IN_TOOL_CATALOG[name].autoApprovalEligible,
      // Opening a page is a first-class action. The other commands require an approved page.
      deferred: name !== 'browser_open',
      async execute({ input, signal, turnId }) {
        signal.throwIfAborted();
        const parsed = schema.safeParse(input);
        if (!parsed.success) return failure(toolValidationError(parsed.error));
        try {
          return await run(parsed.data, { sessionId, turnId, signal });
        } catch {
          signal.throwIfAborted();
          const state = browser.activity(sessionId);
          return failure(
            state?.turnId === turnId
              ? 'Browser interrupted, loading or reference stale. Outcome uncertain. Read again before deciding. Never replay a change.'
              : 'No active browser. It may have been stopped or isolation is unavailable. Do not reopen automatically.',
          );
        }
      },
    };
  }

  async function finish(
    scope: Parameters<BrowserAccess['use']>[0],
    result: Awaited<ReturnType<BrowserAccess['use']>>,
    next?: 'handover',
    opened = false,
  ): Promise<RuntimeToolResult> {
    // Never replay a mutation or chain onto a stale, private or already handed-back view.
    if (result.kind === 'changed') result = await browser.use(scope, { action: 'read' });
    if (next && result.kind === 'page' && !('handover' in result)) {
      result = await browser.use(scope, { action: next });
    }
    const state = browser.activity(sessionId);
    const returned = 'handover' in result ? result : undefined;
    const signIn = returned?.handover === 'login';
    return {
      // A sign-in can interrupt an open before any of the requested page actions run.
      ...(opened && (!returned || signIn) ? { addTools: ['browser_use'] } : {}),
      instructions: {
        key: BROWSER_GUIDANCE_KEY,
        text: signIn ? loginGuidance : returned ? handbackGuidance : liveGuidance,
      },
      value: {
        site: state?.site ?? '',
        status: result.kind,
        ...(result.kind === 'page'
          ? { title: result.title, tab: result.tab, tabs: result.tabs }
          : {}),
      },
      modelValue: returned
        ? {
            event:
              'The user has finished operating the page and returned control to you. Here is their latest screen.',
            ...returned,
            control: 'agent',
            elements: returned.elements.map(({ ref, role, label, href }) =>
              href ? [ref, role, label, href] : [ref, role, label],
            ),
          }
        : result,
      artifacts: [],
    };
  }

  const openSite = tool(
    'browser_open',
    'Open website',
    'Open silently using the app browser session. Include requested scroll and control. Sign-in pauses automatically. Open tabs one at a time, up to four at one origin per turn. Use browser_use for existing tabs.',
    open,
    async ({ url, purpose, scroll, next }, scope) => {
      let result = await browser.open(scope, url, purpose);
      if (scroll && result.kind === 'page' && !('handover' in result)) {
        result = await browser.use(scope, { action: 'scroll', direction: scroll });
      }
      return finish(scope, result, next, true);
    },
  );
  openSite.checkTurnAccess = (input, turnId) => {
    const parsed = open.safeParse(input);
    if (!parsed.success) return { block: toolValidationError(parsed.error) };
    return browser.checkOpenAccess(sessionId, turnId, parsed.data.url);
  };
  openSite.approvalInput = (input) => ({ site: new URL(open.parse(input).url).origin, input });
  const tools = [
    openSite,
    tool(
      'browser_use',
      'Use website',
      'Operate the approved live page. Read for current revision and numeric refs. Click same-origin links, disclosure controls or tabs. For role search use action search with public query text to open results directly. For searchbox use fill only. Scroll, go back or switch browser tabs (1-based). Changes include a fresh page when ready. If navigation is pending, read again instead of repeating an action. Include next="handover" for immediate user control and wait for the new viewport. Never enter secrets, submit forms, pay, or send.',
      usePage,
      async ({ command, next }, scope) => finish(scope, await browser.use(scope, command), next),
    ),
  ];
  if (acceptsImages) {
    const screenshot = tool(
      'browser_capture',
      'Share website screenshot',
      'Ask to send the current visible page as an image to the model. It may be retained in context. Only use when text is insufficient and no sensitive information is visible.',
      capture,
      async (_, scope) => ({
        value: { status: 'captured', site: browser.activity(sessionId)?.site ?? '' },
        modelImages: [{ data: await browser.capture(scope), mediaType: 'image/jpeg' }],
        artifacts: [],
      }),
    );
    screenshot.checkTurnAccess = (_, turnId) => {
      const page = browser.activity(sessionId);
      return page?.turnId === turnId && page.tabId && page.control === 'agent'
        ? undefined
        : { block: 'A screenshot needs an active page under agent control in this turn.' };
    };
    screenshot.approvalInput = (input) => ({
      site: browser.activity(sessionId)?.site ?? '',
      input,
    });
    tools.push(screenshot);
  }
  return tools;
}
