import * as z from 'zod';

import { isPublicWebUrl } from '@/backend/services/http';
import type { BrowserViewport } from '@/shared/contracts/browser';

import { pageControls, pageVisibility } from './pageDom';
import { pageSnapshot } from './pageSnapshot';

export function browserUrl(address: string) {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'https:' ||
    !isPublicWebUrl(url) ||
    url.port ||
    url.pathname.startsWith('//')
  ) {
    return undefined;
  }
  return url;
}

const target = { revision: z.string().min(1).max(128), ref: z.number().int().nonnegative() };
const optionalTarget = { revision: target.revision.optional(), ref: target.ref.optional() };
const query = z.string().trim().min(1).max(500);

export const browserAction = z
  .discriminatedUnion('action', [
    z.strictObject({ action: z.literal('read'), ...optionalTarget }),
    z.strictObject({ action: z.literal('find'), text: query }),
    z.strictObject({
      action: z.literal('wait'),
      text: query,
      state: z.enum(['visible', 'hidden']).optional(),
    }),
    z.strictObject({ action: z.literal('click'), ...target }),
    z.strictObject({ action: z.enum(['fill', 'search']), ...target, text: z.string().max(500) }),
    z
      .strictObject({
        action: z.literal('scroll'),
        direction: z.enum(['up', 'down']),
        ...optionalTarget,
      })
      .describe(
        'Omit ref and revision to scroll the page; supply both only for a listed scroll region.',
      ),
    z.strictObject({ action: z.literal('back') }),
    z.strictObject({ action: z.literal('switch'), tab: z.number().int().positive() }),
    z.strictObject({ action: z.literal('handover'), reason: z.literal('login').optional() }),
  ])
  .refine(
    (command) =>
      ('ref' in command && command.ref !== undefined) ===
      ('revision' in command && command.revision !== undefined),
    'Supply ref and revision together.',
  );
export type BrowserAction = z.infer<typeof browserAction>;

const actions = z.array(z.enum(['read', 'click', 'fill', 'search', 'scroll'])).max(5);
const unavailableReason = z.enum(['disabled', 'covered', 'cross_origin', 'unsupported']);
const element = z.object({
  ref: target.ref,
  group: target.ref.optional(),
  label: z.string().max(120),
  role: z.string().max(30),
  href: z.string().max(2048).optional(),
  actions,
  reason: unavailableReason.optional(),
  expanded: z.boolean().optional(),
  selected: z.boolean().optional(),
});

const snapshot = z.object({
  kind: z.literal('page'),
  title: z.string().max(160),
  text: z.string().max(6000),
  revision: target.revision,
  elements: z.array(element).max(64),
  truncated: z.boolean(),
  busy: z.boolean().optional(),
  matched: z.boolean().optional(),
  scroll: z.object({ delta: z.number(), atBoundary: z.boolean() }).optional(),
});

export type BrowserPage = z.infer<typeof snapshot>;
export const pageResult = z.discriminatedUnion('kind', [
  snapshot,
  z.object({
    kind: z.literal('unavailable'),
    reason: unavailableReason.or(z.enum(['moving', 'hidden'])),
    actions,
  }),
  z.object({ kind: z.enum(['dispatched', 'login', 'manual', 'stale']) }),
]);
export type PageResult = z.infer<typeof pageResult>;

/**
 * Only the application supplies executable source. Keep fixed WebView programs as literals:
 * Hermes does not preserve function source. Page data and model arguments remain data.
 */
export function pageScript(
  origin: string,
  command: BrowserAction,
  revision: string,
  viewport?: BrowserViewport,
) {
  const input = JSON.stringify({ origin, command, revision, viewport });
  return `(() => {
    const {origin, command, revision, viewport} = ${input};
    if (location.origin !== origin) return {kind:'stale'};
    if (!document.body) return {loading:true};
    ${pageVisibility}
    const blocked = actionRequired();
    if (blocked) return blocked;
    ${pageControls}
    const key = '__cherryBrowserPage';
    const previous = window[key];
    let target;
    if (command.ref !== undefined) {
      if (!previous || previous.revision !== command.revision ||
          previous.document !== document || previous.url !== location.href) return {kind:'stale'};
      const entry = previous.entries.get(command.ref);
      if (!entry) return {kind:'stale'};
      const problem = checkTarget(entry);
      if (problem) return problem;
      target = entry.node;
    }
    // Consume the reference before any event can run website code. Only a
    // pre-dispatch check may ask the runtime to wait on this same reference.
    delete window[key];
    if (command.action === 'scroll') {
      if (modal && !target && !scrollable(modal))
        return snapshot(document.body, {delta:0, atBoundary:true});
      const scroll = move(target || modal);
      const after = actionRequired();
      if (after) return after;
      return snapshot(document.body, scroll);
    }
    if (['read', 'find', 'wait'].includes(command.action)) return snapshot(target || document.body);
    if (command.action === 'back') history.back();
    else if (target) activate(target);
    else return unavailable('unsupported');
    return {kind:'dispatched'};

    ${pageSnapshot}
  })()`;
}
