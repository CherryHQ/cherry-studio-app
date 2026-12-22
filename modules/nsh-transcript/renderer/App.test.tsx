import { type App, expect, open, test } from 'nsh/test';

import type { TranscriptEvent, TranscriptPacket } from '../protocol';

function reader(...order: string[]) {
  const initial: TranscriptPacket = { sequence: 1, order };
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

test('recycles distant cells and remembers their measured heights', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => 'q' + i);
  const app = await reader(...rows);
  await waitForInlineWindow(app, 'q499', 'q0');
  const slot = 'id:nsh-message-q499';
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'q499', height: 270 });
  expect(app.layout(slot)?.height).toBe(270);
  await patch(app, { sequence: 2, scrollTo: 'q0' });
  await waitForInlineWindow(app, 'q0', 'q499');
  await patch(app, { sequence: 3, scrollTo: 'q250' });
  await waitForInlineWindow(app, 'q250', 'q0');
  await patch(app, { sequence: 4, followEnd: true });
  await waitForInlineWindow(app, 'q499', 'q250');
  expect(app.layout(slot)?.height).toBe(270);
  const reports = events(app).filter((event) => event.kind === 'mounted');
  expect(reports.length < reports.at(-1)!.ids.length).toBe(true);
});

test('tracks mounted rows across prepend, replacement and removal', async () => {
  const app = await reader('a', 'q', 'b');
  const current = () =>
    events(app)
      .findLast((e) => e.kind === 'mounted')
      ?.ids.slice()
      .sort();
  expect(current()).toEqual(['a', 'b', 'q']);
  await patch(app, { sequence: 2, order: ['c', 'a', 'q', 'b'] });
  expect(current()).toEqual(['a', 'b', 'c', 'q']);
  await patch(app, { sequence: 3, order: ['c', 'q', 'b'] });
  expect(current()).toEqual(['b', 'c', 'q']);
  await patch(app, { sequence: 4, order: ['q', 'b'] });
  expect(current()).toEqual(['b', 'q']);
});

test('updates layout for streaming and expanding cards and rejects delayed measurements', async () => {
  const app = await reader('a', 'q');
  const slot = 'id:nsh-message-a';
  expect(app.nativeProps(slot)).toEqual({ name: 'cherry.message', props: { messageId: 'a' } });
  const initial = app.layout(slot)?.height;
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'a', height: 321 });
  expect(app.layout(slot)?.height).toBe(321);
  const top = app.layout('id:nsh-message-q')!.y;
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'a', height: 123 });
  expect(app.layout('id:nsh-message-q')?.y).toBe(top - 198);
  await patch(app, { sequence: 2, order: ['b', 'q'] });
  const next = 'id:nsh-message-b';
  await app.nativeEvent(next, 'sizeChange', { messageId: 'a', height: 505 });
  await app.nativeEvent(next, 'sizeChange', { messageId: 'b', height: 0 });
  expect(app.layout(next)?.height).toBe(initial);
});

test('confirms a jump only for a rendered target', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => 'q' + i);
  const app = await reader(...rows);
  await patch(app, { sequence: 2, scrollTo: 'q2' });
  expect(app.shows('id:nsh-message-q2')).toBe(true);
  expect(events(app).findLast((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 2,
    reached: 'q2',
  });
  await patch(app, { sequence: 3, scrollTo: 'missing' });
  expect(events(app).findLast((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 3,
  });
});

test('resizing and prepending history preserve reading until an explicit send', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => 'q' + i);
  const app = await reader(...rows);
  await app.setViewport(390, 380);
  expect(app.shows('id:nsh-message-q39')).toBe(true);
  await patch(app, { sequence: 2, scrollTo: 'q4' });
  await app.setViewport(390, 720);
  expect(app.shows('id:nsh-message-q4')).toBe(true);
  expect(app.shows('id:nsh-message-q39')).toBe(false);
  const order = ['older', ...rows, 'reply'];
  await patch(app, { sequence: 3, order });
  expect(app.shows('id:nsh-message-q4')).toBe(true);
  expect(events(app).findLast((e) => e.kind === 'position')?.tailVisible).toBe(false);
  await patch(app, { sequence: 4, order: [...order, 'sent'], followEnd: true });
  expect(app.shows('id:nsh-message-sent')).toBe(true);
  expect(events(app).findLast((e) => e.kind === 'position')).toEqual({
    kind: 'position',
    id: '',
    offset: 0,
    progress: 1,
    tailVisible: true,
  });
});

test('follows a growing answer, then leaves an earlier position alone', async () => {
  const app = await reader('question', 'reply');
  await app.setViewport(390, 450);
  const slot = 'id:nsh-message-reply';
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'reply', height: 2100 });
  const bottom = () => app.layout(slot)!.y + app.layout(slot)!.height;
  expect(bottom() <= 450).toBe(true);
  await app.scroll('id:nsh-message-list', -600);
  const y = app.layout(slot)!.y;
  await app.nativeEvent(slot, 'sizeChange', { messageId: 'reply', height: 2700 });
  expect(app.layout(slot)?.y).toBe(y);
  await patch(app, { sequence: 2, followEnd: true });
  expect(bottom() <= 450).toBe(true);
});

test('uses the standard top gutter and reserves only the requested space below the last row', async () => {
  const app = await reader('q', 'a');
  await app.setViewport(390, 600);
  await patch(app, { sequence: 2, insets: { top: 80, bottom: 16 } });
  expect(app.layout('id:nsh-message-q')?.y).toBe(92);
  await app.nativeEvent('id:nsh-message-a', 'sizeChange', { messageId: 'a', height: 730 });
  await patch(app, { sequence: 3, followEnd: true });
  const last = app.layout('id:nsh-message-a')!;
  expect(last.y + last.height).toBe(584);
});
