import * as z from 'zod';

import {
  browserAction,
  BrowserRuntimeError,
  type BrowserAction,
  type BrowserErrorSourceCode,
  type BrowserRuntime,
} from '@/backend/services/browser';
import { BUILT_IN_TOOL_CATALOG } from '@/shared/data/builtInTools/catalog';

import {
  createErrorToolResult,
  type RuntimeError,
  type RuntimeTool,
  type RuntimeToolCall,
  type RuntimeToolResult,
} from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';

export const BROWSER_GUIDANCE_KEY = 'browser:guidance';
const BROWSER_FAILURE_GROUP = 'browser';
const INTERRUPTED_MESSAGE =
  'Browser interrupted, loading or reference stale. Outcome uncertain. Read again before deciding. Never replay a change.';
const NO_ACTIVE_BROWSER_MESSAGE =
  'No active browser. Open a website with browser_open first, or check whether it was stopped.';
const liveGuidance =
  'Continue on the open page via browser_use. Use tool_search for other deferred actions if needed.';
const loginGuidance = `## Control returned
The user returned control after a sign-in step. Inspect the fresh page. Do not assume authentication succeeded. Continue remaining actions via browser_use only if requested. Earlier planned actions may not have run. Never ask for credentials.`;
const handbackGuidance = `## Control returned
Manual interaction is OVER. Respond to the user's post-return request now, using the latest screen. No transfer announcement or waiting. Only for further interaction use browser_use (load via tool_search if absent).`;

export type BrowserAccess = Pick<
  BrowserRuntime,
  'isAvailable' | 'checkOpenAccess' | 'open' | 'use' | 'capture' | 'activity'
>;

const handover = z
  .enum(['handover', 'login'])
  .optional()
  .describe(
    'Use login for user sign-in, handover for manual selection. Waits for explicit return and reads the shared view.',
  );
const open = z.strictObject({
  url: z.string().trim().max(4096).describe('Public HTTPS without secrets.'),
  purpose: z.string().trim().min(1).max(160).describe('Site action in the user’s language.'),
  scroll: z.enum(['up', 'down']).optional().describe('One screen, only if requested.'),
  next: handover,
});
const usePage = z.strictObject({ command: browserAction, next: handover });
const capture = z.strictObject({ purpose: z.string().trim().min(1).max(160) });

function toolErrorResult(
  code: string,
  message: string,
  options: {
    retryable: boolean;
    sourceCode?: BrowserErrorSourceCode;
    scope?: 'call' | 'tool';
  },
): RuntimeToolResult {
  const error: RuntimeError = {
    code,
    message,
    retryable: options.retryable,
    origin: 'tool',
    ...(options.sourceCode ? { sourceCode: options.sourceCode } : {}),
  };
  return {
    ...createErrorToolResult(error),
    failure: {
      error,
      scope: options.scope ?? 'call',
      ...(options.scope === 'tool' ? { failureGroup: BROWSER_FAILURE_GROUP } : {}),
    },
  };
}

function isolationUnavailableMessage(sourceCode?: BrowserErrorSourceCode) {
  if (sourceCode === 'missing_multi_profile') {
    return 'Built-in isolated browser is unavailable on this device because Android System WebView does not support Multi-Profile isolation. Update Android System WebView and retry, ask the user to open the URL in the system browser, or use web_fetch for public page text. Do not call browser_open again this turn.';
  }
  return 'Built-in isolated browser is unavailable on this device because required WebView isolation features are missing. Update Android System WebView and retry, ask the user to open the URL in the system browser, or use web_fetch for public page text. Do not call browser_open again this turn.';
}

function mapBrowserError(
  name: 'browser_open' | 'browser_use' | 'browser_capture',
  error: unknown,
  activeTurn: boolean,
): RuntimeToolResult {
  if (error instanceof BrowserRuntimeError) {
    switch (error.code) {
      case 'browser_isolation_unavailable':
        return toolErrorResult(error.code, isolationUnavailableMessage(error.sourceCode), {
          retryable: false,
          sourceCode: error.sourceCode,
          scope: 'tool',
        });
      case 'browser_webview_unavailable': {
        const isProfileInit = error.sourceCode === 'profile_init_failed';
        return toolErrorResult(
          error.code,
          isProfileInit
            ? 'Built-in isolated browser profile could not be initialized on this device. Update Android System WebView and retry, ask the user to open the URL in the system browser, or use web_fetch for public page text. Do not call browser_open again this turn.'
            : 'Android System WebView could not be initialized right now (it may be updating or temporarily unavailable). Try again later, update Android System WebView, ask the user to open the URL in the system browser, or use web_fetch for public page text.',
          {
            retryable: !isProfileInit,
            sourceCode: error.sourceCode,
            scope: isProfileInit ? 'tool' : 'call',
          },
        );
      }
      case 'browser_backgrounded':
        return toolErrorResult(
          error.code,
          'Built-in browser requires Cherry Studio to stay in the foreground. Return to the app and retry.',
          { retryable: true, sourceCode: error.sourceCode, scope: 'call' },
        );
      case 'browser_stopped':
        return toolErrorResult(
          error.code,
          'Browser stopped by user. Do not reopen automatically in this turn.',
          { retryable: false, sourceCode: error.sourceCode, scope: 'tool' },
        );
      case 'browser_open_failed':
        return toolErrorResult(
          error.code,
          'Failed to open the built-in browser. You can retry, ask the user to open the URL in the system browser, or use web_fetch for public page text.',
          { retryable: error.retryable, sourceCode: error.sourceCode, scope: 'call' },
        );
      case 'browser_interrupted':
        return toolErrorResult(error.code, INTERRUPTED_MESSAGE, {
          retryable: error.retryable,
          sourceCode: error.sourceCode,
          scope: 'call',
        });
      case 'browser_access_blocked':
        return toolErrorResult(error.code, error.message, {
          retryable: error.retryable,
          sourceCode: error.sourceCode,
          scope: 'call',
        });
      case 'browser_unavailable':
        return toolErrorResult(
          error.code,
          error.sourceCode === 'native_module_missing'
            ? 'Built-in browser is not available in this build. Ask the user to open the URL in the system browser or use web_fetch for public page text.'
            : NO_ACTIVE_BROWSER_MESSAGE,
          {
            retryable: error.retryable,
            sourceCode: error.sourceCode,
            scope: error.sourceCode === 'native_module_missing' ? 'tool' : 'call',
          },
        );
    }
  }
  if (activeTurn) {
    return toolErrorResult('browser_interrupted', INTERRUPTED_MESSAGE, {
      retryable: true,
      sourceCode: 'interrupted',
      scope: 'call',
    });
  }
  if (name === 'browser_open') {
    return toolErrorResult(
      'browser_open_failed',
      'Failed to open the built-in browser. You can retry, ask the user to open the URL in the system browser, or use web_fetch for public page text.',
      { retryable: true, sourceCode: 'unknown_native_error', scope: 'call' },
    );
  }
  return toolErrorResult('browser_unavailable', NO_ACTIVE_BROWSER_MESSAGE, {
    retryable: false,
    sourceCode: 'no_active_browser',
    scope: 'call',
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
      failureGroup: BROWSER_FAILURE_GROUP,
      // Opening a page is a first-class action. The other commands require an approved page.
      deferred: name !== 'browser_open',
      async execute({ input, signal, turnId }) {
        signal.throwIfAborted();
        const parsed = schema.safeParse(input);
        if (!parsed.success) {
          return toolErrorResult('browser_invalid_input', toolValidationError(parsed.error), {
            retryable: false,
            sourceCode: 'invalid_request',
            scope: 'call',
          });
        }
        try {
          return await run(parsed.data, { sessionId, turnId, signal });
        } catch (error) {
          signal.throwIfAborted();
          const state = browser.activity(sessionId);
          return mapBrowserError(name, error, state?.turnId === turnId);
        }
      },
    };
  }

  function unavailableHint(
    result: Awaited<ReturnType<BrowserAccess['use']>>,
    command?: BrowserAction,
  ) {
    if (result.kind !== 'unavailable') return undefined;
    if (command?.action === 'click' && result.reason === 'cross_origin') {
      return 'This link leaves the current origin. If an href is listed, open it with browser_open or use web_fetch for public text; otherwise use web_search or hand over to the user.';
    }
    if (
      command?.action === 'scroll' &&
      command.ref !== undefined &&
      result.reason === 'unsupported'
    ) {
      return 'This element is not scrollable. Omit ref and revision to scroll the page.';
    }
    return undefined;
  }

  async function finish(
    scope: Parameters<BrowserAccess['use']>[0],
    result: Awaited<ReturnType<BrowserAccess['use']>>,
    next?: z.infer<typeof handover>,
    opened = false,
    command?: BrowserAction,
  ): Promise<RuntimeToolResult> {
    // Never replay a mutation or chain onto a stale, private or already handed-back view.
    if (next && result.kind === 'page' && !('handover' in result)) {
      result = await browser.use(scope, {
        action: 'handover',
        ...(next === 'login' ? { reason: 'login' as const } : {}),
      });
    }
    const state = browser.activity(sessionId);
    const returned = 'handover' in result ? result : undefined;
    const signIn = returned?.handover === 'login';
    const page = result.kind === 'page' ? result : undefined;
    const observed = page?.observation;
    const outcome = returned
      ? 'returned'
      : (observed?.outcome ??
        (page?.busy
          ? 'pending'
          : page?.matched === undefined
            ? undefined
            : page.matched
              ? 'found'
              : 'notFound'));
    const hint = unavailableHint(result, command);
    const modelValue = returned
      ? {
          event:
            'The user has finished operating the page and returned control to you. Here is their latest screen.',
          ...returned,
          control: 'agent',
        }
      : !opened && page && observed?.sameTextAs
        ? { ...page, text: '' }
        : hint
          ? { ...result, next: hint }
          : result;
    return {
      ...(page && ((opened && !returned) || signIn) ? { addTools: ['browser_use'] } : {}),
      instructions: {
        key: BROWSER_GUIDANCE_KEY,
        text: signIn ? loginGuidance : returned ? handbackGuidance : liveGuidance,
      },
      value: {
        site: state?.site ?? '',
        status: result.kind,
        ...(page ? { tab: page.tab, tabs: page.tabs } : {}),
        ...(outcome ? { outcome } : {}),
      },
      modelValue,
      artifacts: [],
    };
  }

  const openSite = tool(
    'browser_open',
    'Open website',
    'Open silently using the app browser session. Include requested scroll and next="login" if the user will sign in, even without a visible login form. Use next="handover" for other user control. Open tabs one at a time, up to four per turn; each new origin requires its own approval. Use browser_use for existing tabs.',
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
      `Operate the approved live page. Use only actions listed for a ref, with the latest revision. [#n] groups text with its card. read gets the visible page, or a region with ref and revision. find searches visible text and labels, not the website. wait with text and state visible/hidden waits for a condition. Truncated means omitted, not absent.
Use search to run a public site query, including on dynamic pages. For autocomplete or a dedicated search button, fill first, inspect the updated page and click the listed suggestion or button. Click listed links, cards, tabs and browsing controls. Links marked cross_origin leave the current origin; if an href is listed, open it with browser_open or use web_fetch for public text. Scroll the page by omitting ref and revision, or target a listed scroll region. Switch tabs (1-based) or go back.
Check the content for actual results. A fill or changed view alone proves nothing. sameTextAs references prior unchanged text. On unavailable, use the returned actions or read again for another target. On stale or pending, read again. Keep control during ordinary browsing. Never replay an uncertain action. No secrets, non-search submissions, sending or payments. Use next="login" for sign-in and next="handover" for requested or necessary manual steps.`,
      usePage,
      async ({ command, next }, scope) => {
        const action =
          command.action === 'handover' && next === 'login'
            ? ({ action: 'handover', reason: 'login' } as const)
            : command;
        return finish(scope, await browser.use(scope, action), next, false, action);
      },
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
        modelValue: {
          status: 'captured',
          refsInvalidated: true,
          next: 'Read again before targeting an element.',
        },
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
