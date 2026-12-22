import { type App, expect, open, test } from 'nsh/test';

import { answer, appearance, question } from '../__tests__/_fixtures';
import type { TranscriptEvent, TranscriptPacket, TranscriptRow } from '../protocol';

function reader(...rows: TranscriptRow[]) {
  const initial: TranscriptPacket = {
    sequence: 1,
    order: rows.map((row) => row.id),
    changes: rows,
    appearance,
  };
  return open('./App.tsx', {
    host: { params: { initial: JSON.stringify(initial) }, handlers: { transcript: null } },
  });
}

function events(app: App): TranscriptEvent[] {
  return app.host.posts().map(({ data }) => JSON.parse(String(data)));
}

function patch(app: App, packet: TranscriptPacket) {
  return app.host.send('patch', JSON.stringify(packet));
}

// Recycling can span frames. The scroll command may return before the old bindings are released.
function waitForInlineWindow(app: App, target: string, previous: string) {
  return app.waitUntil(() => {
    const ids = events(app).findLast((event) => event.kind === 'mounted')?.ids ?? [];
    return ids.includes(target) && !ids.includes(previous);
  });
}

const toolbar = {
  buttons: [
    { id: 'copy', label: 'Copy', icon: 'copy' },
    { id: 'readAloud', label: 'Read aloud', icon: 'volume' },
    { id: 'retry', label: 'Regenerate', icon: 'retry' },
    { id: 'answerWith', label: 'Answer with', icon: 'at' },
    { id: 'fork', label: 'Fork', icon: 'fork' },
    { id: 'more', label: 'More', icon: 'more' },
  ],
  usage: { accessibilityLabel: 'Open usage', candidates: ['24 · 0.1s', '24'] },
} as const;

test('streams in place, then renders the shared toolbar order, dimensions and usage', async () => {
  const app = await reader(answer('Hello'));
  expect(events(app).filter((e) => e.kind === 'applied')).toEqual([
    { kind: 'applied', sequence: 1 },
  ]);
  expect(app.nativeProps('id:nsh-header')?.props).toEqual({ messageId: 'header:a' });
  expect(app.shows('label:More')).toBe(false);
  await patch(app, {
    sequence: 2,
    changes: [{ ...answer(' world', false), append: true, toolbar }],
  });
  expect(app.shows('Hello world')).toBe(true);
  const first = app.layout('id:nsh-action-copy')!;
  expect(first.width).toBe(27);
  for (const [i, action] of toolbar.buttons.entries()) {
    expect(app.layout('id:nsh-action-' + action.id)?.x).toBe(first.x + 31 * i);
    await app.press('label:' + action.label);
    expect(events(app).at(-1)).toEqual({ kind: 'toolbar', id: 'a', value: action.id });
  }
  expect(app.shows('24 · 0.1s')).toBe(true);
  await app.press('label:Open usage');
  expect(events(app).at(-1)).toEqual({ kind: 'toolbar', id: 'a', value: 'usage' });
});

test('replaces only the streaming answer, then restores its native toolbar when the card is removed', async () => {
  const app = await reader({ ...question, pending: true }, answer('Before'));
  const slot = { ...answer(''), meta: { inline: true as const } };
  await patch(app, { sequence: 2, changes: [slot] });
  expect(app.shows('Question')).toBe(true);
  expect(app.shows('Before')).toBe(false);
  expect(app.nativeProps('id:nsh-inline-message')?.props).toEqual({ messageId: 'row:a' });
  await patch(app, { sequence: 3, changes: [{ ...slot, pending: false }] });
  expect(app.shows('label:More')).toBe(false);
  expect(events(app).filter((e) => e.kind === 'mounted').length).toBe(1);
  await patch(app, { sequence: 4, changes: [{ ...answer('After', false), toolbar }] });
  expect(app.shows('After')).toBe(true);
  expect(app.shows('label:More')).toBe(true);
  expect(app.nativeProps('id:nsh-header')?.props).toEqual({ messageId: 'header:a' });
});

test('rebinds the RN message when the list recycles a distant cell', async () => {
  const first = { ...answer('', false), meta: { inline: true as const }, id: 'first' };
  const last = { ...first, id: 'last' };
  const rows = Array.from({ length: 100 }, (_, index) => ({ ...question, id: 'q' + index }));
  const app = await reader(first, ...rows, last);
  const current = () => events(app).findLast((e) => e.kind === 'mounted');
  await waitForInlineWindow(app, 'last', 'first');
  expect(current()?.ids.includes('last')).toBe(true);
  const slot = 'id:nsh-inline-message';
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'row:last', height: 270 });
  expect(app.layout(slot)?.height).toBe(270);
  await patch(app, { sequence: 2, changes: [], scrollTo: 'first' });
  await waitForInlineWindow(app, 'first', 'last');
  expect(current()?.ids.includes('first')).toBe(true);
  await patch(app, { sequence: 3, changes: [], scrollTo: 'last' });
  await waitForInlineWindow(app, 'last', 'first');
  expect(current()?.ids.includes('last')).toBe(true);
  expect(app.layout(slot)?.height).toBe(270);
});

test('tracks all mounted rows across prepend, replacement and removal', async () => {
  const a = { ...answer('', false), meta: { inline: true as const } };
  const b = { ...a, id: 'b' };
  const c = { ...a, id: 'c' };
  const app = await reader(a, question, b);
  const current = () =>
    events(app)
      .findLast((e) => e.kind === 'mounted')
      ?.ids.slice()
      .sort();
  expect(current()).toEqual(['a', 'b', 'q']);
  await patch(app, { sequence: 2, order: ['c', 'a', 'q', 'b'], changes: [c] });
  expect(current()).toEqual(['a', 'b', 'c', 'q']);
  await patch(app, {
    sequence: 3,
    order: ['c', 'q', 'b'],
    changes: [{ ...answer('Plain', false), id: 'b' }],
  });
  expect(current()).toEqual(['b', 'c', 'q']);
  expect(app.shows('Plain')).toBe(true);
  await patch(app, { sequence: 4, order: ['q', 'b'], changes: [] });
  expect(current()).toEqual(['b', 'q']);
});

test('a long all-card conversation only requests rows around the current viewport', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({
    ...answer('', false),
    id: 'card' + i,
    meta: { inline: true as const },
  }));
  const app = await reader(...rows);
  const current = () => events(app).findLast((e) => e.kind === 'mounted')?.ids ?? [];
  await waitForInlineWindow(app, 'card499', 'card0');
  await patch(app, { sequence: 2, changes: [], scrollTo: 'card0' });
  await waitForInlineWindow(app, 'card0', 'card499');
  await patch(app, { sequence: 3, changes: [], scrollTo: 'card250' });
  await waitForInlineWindow(app, 'card250', 'card0');
  // One report per mount would cost far more than a batched update at each jump.
  const reports = events(app).filter((event) => event.kind === 'mounted');
  expect(reports.length < current().length).toBe(true);
  expect(current().includes('card499')).toBe(false);
});

test('applies measured native heights to the right slot and rejects delayed size changes', async () => {
  const a = { ...answer('', false), meta: { inline: true as const } };
  const b = { ...a, id: 'b' };
  const app = await reader(a, question);
  const slot = 'id:nsh-inline-message';
  expect(app.nativeProps(slot)).toEqual({ name: 'cherry.message', props: { messageId: 'row:a' } });
  const initial = app.layout(slot)?.height;
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'row:a', height: 321 });
  expect(app.layout(slot)?.height).toBe(321);
  const top = app.layout('text:Question')?.y;
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'row:a', height: 123 });
  expect(app.layout(slot)?.height).toBe(123);
  expect(app.layout('text:Question')?.y).toBe((top ?? 0) - 198);
  await patch(app, { sequence: 2, order: ['b', 'q'], changes: [b] });
  expect(app.nativeProps(slot)?.props).toEqual({ messageId: 'row:b' });
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'row:a', height: 505 });
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'row:b', height: 0 });
  expect(app.layout(slot)?.height).toBe(initial);
});

test('an append does the same native layout work with ten times more offscreen history', async () => {
  const append = async (count: number) => {
    const rows = Array.from({ length: count }, (_, index) => ({
      ...question,
      id: 'q' + (count - index),
      text: 'Question ' + (count - index),
    }));
    const app = await reader(...rows, answer('你好'));
    const before = app.workCounts();
    await patch(app, { sequence: 2, changes: [{ ...answer('，世界'), append: true }] });
    expect(app.shows('你好，世界')).toBe(true);
    const after = app.workCounts();
    return {
      layouts: after.layouts - before.layouts,
      textMeasures: after.textMeasures - before.textMeasures,
      mountItems: after.mountItems - before.mountItems,
      commits: after.commits - before.commits,
      ops: after.ops - before.ops,
    };
  };
  const short = await append(50);
  const long = await append(500);
  expect(short.textMeasures).toBe(1);
  expect(short.mountItems).toBe(1);
  expect(long).toEqual(short);
});

test('folds steps locally and emits only the message and part index for details', async () => {
  const app = await reader({
    ...answer('Done', false),
    meta: {
      processTitle: 'One tool call',
      process: [{ index: 3, label: 'Search', status: 'Finished' }],
      files: [{ index: 5, label: 'Chart.png', image: true }],
      sources: 'Sources',
    },
  });
  expect(events(app).filter((e) => e.kind === 'visible')).toEqual([
    { kind: 'visible', images: ['a'], reasoning: [] },
  ]);
  expect(app.shows('Search')).toBe(false);
  await app.press('One tool call');
  expect(app.shows('Finished')).toBe(true);
  await app.press('Search');
  await app.press('Chart.png');
  await app.press('Sources');
  expect(events(app).slice(-3)).toEqual([
    { kind: 'step', id: 'a', index: 3 },
    { kind: 'file', id: 'a', index: 5 },
    { kind: 'sources', id: 'a' },
  ]);
  await app.press('One tool call');
  expect(app.shows('Search')).toBe(false);
});

test('confirms a jump only for a rendered target', async () => {
  const app = await reader(question, answer('Reply', false));
  await patch(app, { sequence: 2, changes: [], scrollTo: 'q' });
  expect(events(app).findLast((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 2,
    reached: 'q',
  });
});

test('uses only supplied actions for user messages and updates disabled and copied states', async () => {
  const edit = { id: 'edit', label: 'Edit', icon: 'edit' } as const;
  const share = { id: 'share', label: 'Share', icon: 'share' } as const;
  const app = await reader({
    ...question,
    toolbar: { buttons: [toolbar.buttons[0], { ...edit, disabled: true }, share] },
  });
  expect(app.enabled('label:Edit')).toBe(false);
  expect(app.shows('label:More')).toBe(false);
  await patch(app, {
    sequence: 2,
    changes: [
      {
        ...question,
        toolbar: {
          buttons: [share, edit, { id: 'copy', label: 'Copied', icon: 'check', tone: 'success' }],
        },
      },
    ],
  });
  expect(app.shows('label:Copied')).toBe(true);
  expect(app.layout('id:nsh-action-share')!.x < app.layout('id:nsh-action-edit')!.x).toBe(true);
  await app.press('label:Edit');
  expect(events(app).at(-1)).toEqual({ kind: 'toolbar', id: 'q', value: 'edit' });
  await patch(app, { sequence: 3, changes: [{ ...question, toolbar: { buttons: [share] } }] });
  expect(app.shows('label:Edit')).toBe(false);
  expect(app.shows('label:Copied')).toBe(false);
});

test('reports Markdown citation targets instead of opening a URL in the reader', async () => {
  const app = await reader({
    ...answer('[❶](#cherry-source-1)', false),
    meta: { sources: 'Sources' },
  });
  await app.press('text:❶');
  expect(events(app).at(-1)).toEqual({ kind: 'link', id: 'a', value: '#cherry-source-1' });
  expect(app.openedUrls()).toEqual([]);
});

test('reports a fenced block to the host copy handler without clipboard access', async () => {
  const app = await reader(answer('```ts\nconst answer = 42;\n```'));
  await app.press('label:Copy');
  expect(events(app).at(-1)).toEqual({ kind: 'code', id: 'a', value: 'const answer = 42;' });
  expect(app.clipboard()).toBe(null);
});

test('follows tool and image changes in an existing row and removes withdrawn content', async () => {
  const app = await reader(answer(''));
  const meta = {
    processTitle: 'Working',
    processExpanded: true,
    process: [{ index: 1, label: 'Running' }],
    files: [{ index: 2, image: true, label: 'Picture' }],
  };
  await patch(app, { sequence: 2, changes: [{ ...answer(''), meta }] });
  expect(app.shows('Running')).toBe(true);
  expect(app.shows('Picture')).toBe(true);
  await app.press('Working');
  expect(app.shows('Running')).toBe(true);
  await patch(app, {
    sequence: 3,
    changes: [{ ...answer('Ready', false), meta: { ...meta, processExpanded: false } }],
  });
  expect(app.shows('Running')).toBe(false);
  await patch(app, { sequence: 4, changes: [answer('Replaced', false)] });
  expect(app.shows('Picture')).toBe(false);
  expect(app.shows('Working')).toBe(false);
  expect(events(app).filter((e) => e.kind === 'visible')).toEqual([
    { kind: 'visible', images: ['a'], reasoning: [] },
    { kind: 'visible', images: [], reasoning: [] },
  ]);
});

test('scrolls a virtualized list to an earlier turn outside its starting viewport', async () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...question,
    id: 'q' + index,
    text: 'Turn ' + index,
  }));
  const app = await reader(...rows);
  expect(app.shows('Turn 49')).toBe(true);
  await patch(app, { sequence: 2, changes: [], scrollTo: 'q2' });
  expect(app.shows('Turn 2')).toBe(true);
  expect(events(app).findLast((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 2,
    reached: 'q2',
  });
});

test('resizing for the composer preserves the live edge and leaves an earlier turn alone', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    ...question,
    id: 'q' + i,
    text: 'Question ' + i,
  }));
  const app = await reader(...rows);
  await app.setViewport(390, 380);
  expect(app.shows('Question 39')).toBe(true);
  expect(app.shows('label:Latest')).toBe(false);
  await patch(app, { sequence: 2, changes: [], scrollTo: 'q4' });
  expect(app.shows('label:Latest')).toBe(true);
  await app.setViewport(390, 720);
  expect(app.shows('Question 4')).toBe(true);
  expect(app.shows('Question 39')).toBe(false);
  const older = { ...question, id: 'older', text: 'Older question' };
  await patch(app, { sequence: 3, changes: [older], order: [older, ...rows].map((r) => r.id) });
  expect(app.shows('Question 4')).toBe(true);
  const streaming = { ...answer('Generating'), id: 'new' };
  const order = [older, ...rows, streaming].map((r) => r.id);
  await patch(app, { sequence: 4, order, changes: [streaming] });
  await patch(app, {
    sequence: 5,
    changes: [{ ...streaming, text: ' more '.repeat(300), append: true }],
  });
  expect(app.shows('Question 4')).toBe(true);
  const sent = { ...question, id: 'sent', text: 'Latest user question' };
  await patch(app, { sequence: 6, order: [...order, 'sent'], changes: [sent], followSend: true });
  expect(app.shows('Latest user question')).toBe(true);
  expect(app.shows('label:Latest')).toBe(false);
});

test('follows a growing answer at the live edge and lets a reader return after scrolling away', async () => {
  const app = await reader(question, answer('Start'));
  await app.setViewport(390, 450);
  await patch(app, {
    sequence: 2,
    changes: [{ ...answer('\n\nA paragraph for the live answer.'.repeat(55)), append: true }],
  });
  expect(app.shows('label:Latest')).toBe(false);
  await app.scroll('id:nsh-message-list', -600);
  expect(app.shows('label:Latest')).toBe(true);
  await patch(app, {
    sequence: 3,
    changes: [{ ...answer('\n\nLast paragraph.', false), toolbar, append: true }],
  });
  expect(app.shows('label:Latest')).toBe(true);
  await app.press('label:Latest');
  expect(app.shows('label:Latest')).toBe(false);
  expect(app.shows('label:More')).toBe(true);
  expect(events(app).findLast((e) => e.kind === 'position')).toEqual({
    kind: 'position',
    id: '',
    offset: 0,
    progress: 1,
  });
});

test('offers recovery for an error without losing the model or a translated answer', async () => {
  const app = await reader({
    ...answer('Partial', false),
    status: 'Timed out',
    details: true,
    meta: { failed: true },
    toolbar: { translation: true, buttons: [{ id: 'retry', label: 'Retry', icon: 'retry' }] },
  });
  expect(app.shows('Timed out')).toBe(true);
  expect(app.nativeProps('id:nsh-translation')?.props).toEqual({ messageId: 'translation:a' });
  expect(app.nativeProps('id:nsh-header')?.props).toEqual({ messageId: 'header:a' });
  await app.press('Show');
  await app.press('label:Retry');
  expect(events(app).slice(-2)).toEqual([
    { kind: 'details', id: 'a' },
    { kind: 'toolbar', id: 'a', value: 'retry' },
  ]);
});

test('requests a visible preview on expansion and releases it when the process closes', async () => {
  const step = { index: 0, label: 'Thought', reasoning: true };
  const row = { ...answer('Result', false), meta: { processTitle: 'Process', process: [step] } };
  const app = await reader(row);
  expect(events(app).filter((e) => e.kind === 'visible')).toEqual([]);
  await app.press('Process');
  expect(events(app).findLast((e) => e.kind === 'visible')).toEqual({
    kind: 'visible',
    images: [],
    reasoning: ['a'],
  });
  await patch(app, {
    sequence: 2,
    changes: [{ ...row, meta: { ...row.meta, process: [{ ...step, preview: 'Short preview' }] } }],
  });
  expect(app.shows('Short preview')).toBe(true);
  await app.press('Short preview');
  expect(events(app).at(-1)).toEqual({ kind: 'step', index: 0, id: 'a' });
  await app.press('Process');
  expect(app.shows('Short preview')).toBe(false);
  expect(events(app).findLast((e) => e.kind === 'visible')).toEqual({
    kind: 'visible',
    images: [],
    reasoning: [],
  });
});
