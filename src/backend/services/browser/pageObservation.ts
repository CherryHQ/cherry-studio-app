import type { BrowserAction, BrowserPage, PageResult } from './page';

export const PAGE_SETTLE_MS = 1800;

type Observation = {
  outcome: 'changed' | 'unchanged' | 'pending' | 'moved' | 'boundary' | 'ready' | 'timeout';
  changes: string[];
  sameTextAs?: string;
};

export type ObservedPage = BrowserPage & { observation?: Observation };
export type BlockedPage =
  | { kind: 'login' | 'manual' | 'stale' }
  | Extract<PageResult, { kind: 'unavailable' }>;

// A revision identifies one read, not a content change. Ignore it when comparing views.
function pageChanges(before: BrowserPage, after: BrowserPage) {
  const changes: string[] = [];
  if (before.title !== after.title) changes.push('title');
  if (before.text !== after.text) changes.push('text');
  if (JSON.stringify(before.elements) !== JSON.stringify(after.elements)) changes.push('elements');
  if (before.truncated !== after.truncated) changes.push('truncated');
  return changes;
}

function blocked(result: Exclude<PageResult, BrowserPage>): BlockedPage {
  if (result.kind === 'dispatched') throw new Error('Missing page after action.');
  return result.kind === 'unavailable' ? result : { kind: result.kind };
}

function loading(page: BrowserPage) {
  return page.busy || (!page.text && !page.elements.length && page.matched === undefined);
}

/**
 * A mutation gets a short settling window. Only an explicit wait spends the entire
 * navigation budget looking for a condition. The callback cannot replay an action.
 */
export async function observePage(
  command: BrowserAction,
  initial: PageResult,
  before: BrowserPage | undefined,
  read: () => Promise<PageResult>,
  deadline: number,
): Promise<ObservedPage | BlockedPage> {
  if (initial.kind !== 'page' && initial.kind !== 'dispatched') return blocked(initial);
  const scroll = initial.kind === 'page' ? initial.scroll : undefined;
  const wait = command.action === 'wait' ? command : undefined;
  if (initial.kind === 'page' && wait && wait.state !== 'hidden' && initial.matched)
    return { ...initial, observation: { outcome: 'ready', changes: [] } };
  if (initial.kind === 'page' && !scroll && !wait) {
    // An explicit read always delivers the entire requested view, even after compaction.
    if (command.action !== 'read' || command.ref !== undefined) return initial;
    if (!loading(initial)) {
      if (!before) return initial;
      const changes = pageChanges(before, initial);
      return {
        ...initial,
        observation: { changes, outcome: changes.length ? 'changed' : 'unchanged' },
      };
    }
  }

  const until = wait ? deadline : Math.min(deadline, Date.now() + PAGE_SETTLE_MS);
  let last = initial.kind === 'page' ? initial : undefined;
  let interval = 120;
  for (;;) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, Math.min(interval, until - Date.now()))),
    );
    const page = await read();
    if (page.kind !== 'page') return blocked(page);
    const expired = Date.now() >= until;
    if (wait) {
      // Seeing the target is enough. Confirm absence on two non-loading reads.
      const ready =
        wait.state === 'hidden'
          ? last?.matched === false && !loading(last) && page.matched === false && !loading(page)
          : page.matched === true;
      if (ready || expired) {
        return { ...page, observation: { outcome: ready ? 'ready' : 'timeout', changes: [] } };
      }
    } else {
      const stable = last && !loading(last) && !loading(page) && !pageChanges(last, page).length;
      const changes = before ? pageChanges(before, page) : [];
      const moved = scroll && scroll.delta !== 0;
      if (expired || (stable && (moved || scroll?.atBoundary || changes.length || !before))) {
        let outcome: Observation['outcome'] = 'pending';
        if (moved) outcome = 'moved';
        else if (stable) {
          if (changes.length) outcome = 'changed';
          else if (scroll?.atBoundary) outcome = 'boundary';
          else if (before) outcome = 'unchanged';
          else outcome = 'ready';
        }
        const sameText = command.action !== 'read' && before?.text && before.text === page.text;
        return {
          ...page,
          ...(scroll ? { scroll } : {}),
          observation: {
            outcome,
            changes,
            ...(sameText && before ? { sameTextAs: before.revision } : {}),
          },
        };
      }
    }
    last = page;
    // Avoid walking a large document at a high fixed rate during a long wait.
    interval = Math.min(interval * 2, 480);
  }
}
