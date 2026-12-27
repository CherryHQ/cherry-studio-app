import { type App, expect, open, test } from 'nsh/test';

import { parseTranscriptEvent, type TranscriptEvent, type TranscriptPacket } from '../protocol';

const appearance = {
  foreground: '#111111',
  muted: '#686868',
  primary: '#127cff',
  success: '#108040',
  secondary: '#eeeeee',
  bubble: '#efefef',
  destructive: '#ee3333',
  fontSize: 16,
  lineHeight: 24,
  captionSize: 13,
  captionHeight: 18,
  compactSize: 14,
  compactHeight: 20,
  heading: [
    { fontSize: 20, lineHeight: 26 },
    { fontSize: 18, lineHeight: 28 },
  ],
  tertiary: '#777777',
  warning: '#805100',
  link: '#0070cc',
  border: '#cccccc',
  selected: '#555555',
  surface: '#ffffff',
  card: '#fafafa',
  subtleBorder: '#dddddd',
  inlineInk: '#111111',
  inlineCode: '#eeeeee',
  codeBlock: '#eeeeee',
  errorBorder: '#ffdddd',
  errorFill: '#ffeeee',
  errorText: '#bb0000',
  glyphSize: 15,
};
function answer(id: string, text: string, revision = 1) {
  return { id, revision, row: { role: 'assistant' as const, text, pending: true } };
}

function reader(...order: string[]) {
  const initial: TranscriptPacket = { appearance, windowId: 'a', sequence: 1, order };
  return open('./App.tsx', {
    host: { params: { initial: JSON.stringify(initial) }, handlers: { transcript: null } },
  });
}

function events(app: App, windowId = 'a'): TranscriptEvent[] {
  return app.host
    .posts()
    .map(({ data }) => parseTranscriptEvent(String(data), windowId))
    .filter((event) => event !== undefined);
}

function patch(app: App, packet: Omit<TranscriptPacket, 'windowId'>) {
  return app.host.send('patch', JSON.stringify({ windowId: 'a', ...packet }));
}

// Recycling can span frames. The scroll command may return before the old bindings are released.
function waitForWindow(app: App, target: string, previous: string) {
  return app.waitUntil(() => {
    const ids = events(app).findLast((event) => event.kind === 'mounted')?.ids ?? [];
    return ids.includes(target) && !ids.includes(previous);
  });
}

test('recycles distant cells and ignores late content after a row leaves the list window', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => 'q' + i);
  const app = await reader(...rows);
  await waitForWindow(app, 'q499', 'q0');
  const slot = 'id:nsh-message-q499';
  await patch(app, { sequence: 2, rows: [answer('q499', 'Hello world. '.repeat(100))] });
  const measured = app.layout(slot)?.height;
  expect(measured! > 180).toBe(true);
  await patch(app, { sequence: 3, scrollTo: 'q0' });
  await waitForWindow(app, 'q0', 'q499');
  await patch(app, { sequence: 4, scrollTo: 'q250', rows: [answer('q499', 'Stale', 2)] });
  await waitForWindow(app, 'q250', 'q0');
  await patch(app, { sequence: 5, followEnd: true });
  await waitForWindow(app, 'q499', 'q250');
  expect(app.shows('Stale')).toBe(false);
  expect(app.shows('id:nsh-answer')).toBe(false);
  await patch(app, { sequence: 6, rows: [answer('q499', 'Hello world. '.repeat(100), 3)] });
  expect(app.layout(slot)?.height).toBe(measured);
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

test('draws user text, streaming Markdown, tools and the shared actions without embedded children', async () => {
  const app = await reader('q', 'a');
  await patch(app, {
    sequence: 2,
    rows: [
      { id: 'q', revision: 1, row: { role: 'user', text: 'Question' } },
      {
        id: 'a',
        revision: 2,
        row: {
          role: 'assistant',
          author: 'Cherry',
          text: '**Result**',
          pending: true,
          notices: ['Reading'],
        },
      },
    ],
  });
  expect(app.shows('Question')).toBe(true);
  expect(app.shows('Result')).toBe(true);
  expect(app.shows('Reading')).toBe(true);
  expect(app.shows('id:nsh-action-copy')).toBe(false);
  const first = app.layout('id:nsh-message-a')!.height;
  await patch(app, {
    sequence: 3,
    rows: [
      {
        id: 'a',
        revision: 3,
        row: {
          role: 'assistant',
          text: 'Done',
          buttons: [{ id: 'copy', icon: 'copy', label: 'Copy' }],
          more: { label: 'More', items: [{ id: 'share', label: 'Share' }] },
        },
      },
    ],
  });
  expect(app.shows('Done')).toBe(true);
  expect(app.shows('Reading')).toBe(false);
  expect(app.layout('id:nsh-message-a')!.height !== first).toBe(true);
  await app.press('label:Copy');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'a',
    revision: 3,
    action: 'copy',
  });
  await app.press('id:nsh-action-more');
  await app.press('Share');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'a',
    revision: 3,
    action: 'share',
  });
});

test('renders HTML, a table, code and a translation in one answer, then selects it in place', async () => {
  const app = await reader('a');
  const text =
    '<strong>Conclusion</strong>\n\n|City|\n|---|\n|Paris|\n\n~~~ts\nconst count = 2\n~~~';
  const row = {
    role: 'assistant' as const,
    text,
    translation: {
      text: '**Résultat**',
      hide: { label: 'Hide', id: 'translation-hide', icon: 'up' as const },
      language: { label: 'Language', items: [] },
    },
    files: ['notes.txt'],
    selection: { label: 'Select reply', selected: false, disabled: false },
  };
  await patch(app, { sequence: 2, rows: [{ id: 'a', revision: 2, row }] });
  expect(app.shows('Conclusion')).toBe(true);
  expect(app.shows('Paris')).toBe(true);
  expect(app.shows('const count = 2')).toBe(true);
  expect(app.shows('Résultat')).toBe(true);
  expect(app.shows('notes.txt')).toBe(true);
  await app.press('label:Select reply');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'a',
    revision: 2,
    action: 'select',
  });
});

test('positions an exact history window and requests newer rows at its end', async () => {
  const order = Array.from({ length: 22 }, (_, i) => 'q' + i);
  const initial: TranscriptPacket = {
    appearance,
    windowId: 'a',
    sequence: 1,
    order,
    initialMessageId: 'q10',
  };
  const app = await open('./App.tsx', {
    host: { params: { initial: JSON.stringify(initial) }, handlers: { transcript: null } },
  });
  expect(app.shows('id:nsh-message-q10')).toBe(true);
  expect(events(app).find((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 1,
    reached: 'q10',
  });
  expect(events(app).some((e) => e.kind === 'newer')).toBe(false);
  await app.scroll('id:nsh-message-list', 1600);
  expect(events(app).some((e) => e.kind === 'newer')).toBe(true);
});

test('confirms a jump only for a rendered target', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => 'q' + i);
  const app = await reader(...rows);
  await patch(app, { sequence: 2, scrollTo: 'q2' });
  await app.waitUntil(() => events(app).some((e) => e.kind === 'applied' && e.sequence === 2));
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
  await patch(app, { sequence: 2, rows: [answer('reply', 'A long reply. '.repeat(360))] });
  const bottom = () => app.layout(slot)!.y + app.layout(slot)!.height;
  expect(bottom() <= 450).toBe(true);
  await patch(app, { sequence: 3, rows: [answer('reply', 'A long reply. '.repeat(365), 2)] });
  await app.waitUntil(() => bottom() <= 450);
  await app.scroll('id:nsh-message-list', -600);
  const y = app.layout(slot)!.y;
  await patch(app, { sequence: 4, rows: [answer('reply', 'A long reply. '.repeat(460), 3)] });
  expect(app.layout(slot)?.y).toBe(y);
  await patch(app, { sequence: 5, followEnd: true });
  expect(bottom() <= 450).toBe(true);
});

test('uses the standard top gutter and reserves only the requested space below the last row', async () => {
  const app = await reader('q', 'a');
  await app.setViewport(390, 600);
  await patch(app, { sequence: 2, insets: { top: 80, bottom: 16 } });
  expect(app.layout('id:nsh-message-q')?.y).toBe(92);
  await patch(app, {
    sequence: 3,
    rows: [answer('a', 'Long text. '.repeat(190))],
    followEnd: true,
  });
  const last = app.layout('id:nsh-message-a')!;
  expect(last.y + last.height).toBe(584);
});

test('reuses a list across windows without sharing heights, scroll targets or late patches', async () => {
  const order = Array.from({ length: 60 }, (_, i) => 'q' + i);
  const app = await reader(...order);
  await waitForWindow(app, 'q59', 'q0');
  const slot = 'id:nsh-message-q59';
  await patch(app, { sequence: 2, rows: [answer('q59', 'Old text')] });
  await app.host.send(
    'window',
    JSON.stringify({
      windowId: 'b',
      sequence: 1,
      order: order.slice(0, 20),
      initialMessageId: 'q4',
      initialOffset: 26,
    }),
  );
  await app.waitUntil(() => events(app, 'b').some((e) => e.kind === 'applied'));
  expect(app.shows('id:nsh-message-q4')).toBe(true);
  expect(events(app, 'b').find((e) => e.kind === 'applied')).toEqual({
    kind: 'applied',
    sequence: 1,
    reached: 'q4',
  });
  expect(events(app, 'b').some((e) => e.kind === 'newer')).toBe(false);
  expect(events(app, 'b').findLast((e) => e.kind === 'position')?.offset).toBe(26);
  await patch(app, { sequence: 2, order: ['stale'] });
  expect(app.shows('id:nsh-message-q4')).toBe(true);
  await app.host.send('window', JSON.stringify({ windowId: 'c', sequence: 1, order }));
  expect(app.shows(slot)).toBe(true);
  expect(events(app, 'c').findLast((e) => e.kind === 'mounted')?.ids).toContain('q59');
  expect(app.layout(slot)?.height).toBe(180);
  await patch(app, { sequence: 2, rows: [answer('q59', 'Stale')] });
  expect(app.shows('Stale')).toBe(false);
  await app.host.send(
    'patch',
    JSON.stringify({ windowId: 'c', sequence: 2, rows: [answer('q59', 'Current')] }),
  );
  expect(app.shows('Current')).toBe(true);
});

test('keeps visible rows subscribed as a short chat is replaced and placeholders resize', async () => {
  const app = await reader('q0', 'q1');
  const order = Array.from({ length: 160 }, (_, i) => 'q' + i);
  const windowId = 'long';
  await app.host.send('window', JSON.stringify({ windowId, sequence: 1, order }));
  const requested = () =>
    events(app, windowId).findLast((event) => event.kind === 'mounted')?.ids ?? [];
  await app.waitUntil(() => requested().includes('q159'));
  const rows = requested().map((id) => answer(id, id + ' end'));
  await app.host.send('patch', JSON.stringify({ windowId, sequence: 2, rows }));
  await app.setViewport(390, 430);
  const text = 'Last reply. '.repeat(42).trim();
  const tail = answer('q159', text, 2);
  await app.host.send('patch', JSON.stringify({ windowId, sequence: 3, rows: [tail] }));
  await app.setViewport(390, 800);
  expect(app.shows('id:nsh-message-q159')).toBe(true);
  for (const id of order.slice(-10)) {
    const layout = app.layout('id:nsh-message-' + id);
    if (layout && !layout.clipped && !layout.hidden) expect(requested()).toContain(id);
  }
  expect(app.shows(text)).toBe(true);
});

test('keeps completed Markdown visible while the last paragraph streams and settles', async () => {
  const app = await reader('a');
  const prefix = '## Completed heading\n\nFirst paragraph.\n\n';
  const tail = 'The **last** paragraph.';
  for (let i = 1; i <= tail.length; i++) {
    const update = answer('a', prefix + tail.slice(0, i), i);
    update.row.pending = i < tail.length;
    await patch(app, { sequence: i + 1, rows: [update] });
    expect(app.shows('Completed heading')).toBe(true);
    expect(app.shows('First paragraph.')).toBe(true);
  }
  expect(app.shows('The last paragraph.')).toBe(true);
});

test('an empty window can receive its first message after replacing a long conversation', async () => {
  const app = await reader(...Array.from({ length: 100 }, (_, i) => 'q' + i));
  await app.host.send('window', JSON.stringify({ windowId: 'empty', sequence: 1, order: [] }));
  expect(events(app, 'empty').some((e) => e.kind === 'applied' && e.sequence === 1)).toBe(true);
  expect(app.shows('id:nsh-message-q99')).toBe(false);
  await app.host.send('patch', JSON.stringify({ windowId: 'empty', sequence: 2, order: ['q99'] }));
  expect(app.shows('id:nsh-message-q99')).toBe(true);
  expect(events(app, 'empty').findLast((e) => e.kind === 'mounted')?.ids).toEqual(['q99']);
});

test('embeds a live card between Markdown blocks and updates a metric without replacing the row', async () => {
  const app = await reader('a');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 1,
        row: {
          role: 'assistant',
          text: '',
          sections: ['Before', { key: 'card:0', fallback: 'summary' }, 'After'],
        },
      },
    ],
    parts: [
      {
        id: 'a',
        key: 'card:0',
        revision: 2,
        part: { kind: 'card', label: 'Budget', children: ['days', 'cost', 'action'] },
      },
      {
        id: 'a',
        key: 'days',
        revision: 3,
        part: {
          kind: 'stepper',
          label: 'Days',
          field: 'field1',
          min: 1,
          max: 7,
          value: 3,
          increase: 'More days',
          decrease: 'Fewer days',
        },
      },
      { id: 'a', key: 'cost', revision: 4, part: { kind: 'metric', label: 'Cost', value: '$270' } },
      {
        id: 'a',
        key: 'action',
        revision: 5,
        part: { kind: 'button', label: 'Plan trip', variant: 'default' },
      },
    ],
  });
  for (const text of ['Before', 'Budget', 'Days', '$270', 'Plan trip', 'After'])
    expect(app.shows(text)).toBe(true);
  expect(app.shows('summary')).toBe(false);
  await app.press('label:More days');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'a',
    part: 'days',
    revision: 3,
    action: 'field1',
    value: 4,
  });
  await patch(app, {
    sequence: 3,
    parts: [
      { id: 'a', key: 'cost', revision: 6, part: { kind: 'metric', label: 'Cost', value: '$360' } },
    ],
  });
  expect(app.shows('$360')).toBe(true);
  expect(app.shows('$270')).toBe(false);
  expect(app.spanStyle('text:Plan trip').color).toBe('#ffffffff');
  expect(app.layout('label:Plan trip')!.height >= 44).toBe(true);
  await app.press('label:Plan trip');
  expect(events(app).findLast((e) => e.kind === 'action')?.action).toBe('press');
  await patch(app, { sequence: 4, parts: [{ id: 'a', key: 'card:0', revision: 7 }] });
  expect(app.shows('summary')).toBe(true);
  expect(app.shows('Plan trip')).toBe(false);
});

test('thumbnails and documents emit only their registered preview action', async () => {
  const app = await reader('q');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'q',
        revision: 1,
        row: { role: 'user', text: 'Describe', files: ['cat', 'paper.pdf'] },
      },
    ],
    parts: [
      {
        id: 'q',
        key: 'file:0',
        revision: 2,
        part: {
          kind: 'file',
          label: 'cat',
          thumbnail:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        },
      },
      { id: 'q', key: 'file:1', revision: 3, part: { kind: 'file', label: 'paper.pdf' } },
    ],
  });
  expect(app.layout('id:nsh-thumbnail')?.width).toBe(112);
  expect(app.layout('id:nsh-thumbnail')?.height).toBe(112);
  await app.press('id:nsh-thumbnail');
  expect(events(app).findLast((e) => e.kind === 'action')?.part).toBe('file:0');
  await app.press('paper.pdf');
  expect(events(app).findLast((e) => e.kind === 'action')?.part).toBe('file:1');
});

test('renders inline image bytes without fetching model-provided network or file locations', async () => {
  const app = await reader('a');
  const src =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await patch(app, {
    sequence: 2,
    rows: [answer('a', '![tile](' + src + ')\n\n![external](https://example.org/cat.png)')],
  });
  expect(app.shows('id:nsh-inline-image')).toBe(true);
  expect(app.shows('external')).toBe(true);
});

test('reports a single calendar day before the completed local range', async () => {
  const app = await reader('a');
  const dates = (value: string) => ({
    id: 'a',
    key: 'dates',
    revision: 1,
    part: { kind: 'dateRange' as const, label: 'Trip', field: 'trip', value },
  });
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 1,
        row: { role: 'assistant', text: '', sections: [{ key: 'dates', fallback: '' }] },
      },
    ],
    parts: [dates('2028-02-10/2028-02-11')],
  });
  await app.press('label:2028-02-14');
  expect(events(app).findLast((e) => e.kind === 'action')?.value).toBe('2028-02-14');
  await patch(app, { sequence: 3, parts: [dates('2028-02-14')] });
  await app.press('label:2028-02-29');
  expect(events(app).findLast((e) => e.kind === 'action')?.value).toBe('2028-02-14/2028-02-29');
});

test('reports text edits and toggle changes to the owning fields, without submitting the form', async () => {
  const app = await reader('a');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 1,
        row: { role: 'assistant', text: '', sections: [{ key: 'card', fallback: '' }] },
      },
    ],
    parts: [
      {
        id: 'a',
        key: 'card',
        revision: 2,
        part: { kind: 'card', label: 'Preferences', children: ['name', 'flag', 'choice', 'table'] },
      },
      {
        id: 'a',
        key: 'name',
        revision: 3,
        part: { kind: 'input', label: 'Name', field: 'email', value: '' },
      },
      {
        id: 'a',
        key: 'flag',
        revision: 4,
        part: { kind: 'switch', label: 'Active', field: 'active', value: false },
      },
      {
        id: 'a',
        key: 'choice',
        revision: 5,
        part: {
          kind: 'choice',
          label: 'City',
          field: 'city',
          options: ['Paris', 'London'],
          selected: [0],
        },
      },
      {
        id: 'a',
        key: 'table',
        revision: 6,
        part: {
          kind: 'table',
          label: 'Data',
          rows: [
            ['Price', 'Quantity'],
            ['12', '4'],
          ],
        },
      },
    ],
  });
  expect(app.shows('Quantity')).toBe(true);
  await app.type('label:Name', 'Ada');
  expect(events(app).findLast((e) => e.kind === 'action')?.value).toBe('Ada');
  await app.press('label:Active');
  expect(events(app).findLast((e) => e.kind === 'action')?.value).toBe(true);
  await app.press('London');
  expect(events(app).findLast((e) => e.kind === 'action')?.value).toBe(1);
});

test('opening a long process preserves the reading position until returning to the tail', async () => {
  const app = await reader('turn');
  await app.setViewport(390, 380);
  const header = { kind: 'process' as const, label: 'Tool calls' };
  await patch(app, {
    sequence: 2,
    rows: [{ id: 'turn', revision: 1, row: { role: 'assistant', process: true, text: 'Result' } }],
    parts: [{ id: 'turn', key: 'process', revision: 2, part: { ...header, expanded: false } }],
  });
  const start = app.layout('id:nsh-process')!.y;
  await app.press('id:nsh-process');
  const children = Array.from({ length: 17 }, (_, index) => 'activity:' + index);
  await patch(app, {
    sequence: 3,
    parts: [
      { id: 'turn', key: 'process', revision: 3, part: { ...header, expanded: true, children } },
      ...children.map((key, index) => ({
        id: 'turn',
        key,
        revision: index + 4,
        part: { kind: 'activity' as const, label: 'Tool ' + index },
      })),
    ],
  });
  await app.waitUntil(() => events(app).findLast((e) => e.kind === 'position')?.id === 'turn');
  expect(app.layout('id:nsh-process')!.y).toBe(start);
  await patch(app, { sequence: 4, followEnd: true });
  expect(events(app).findLast((e) => e.kind === 'position')?.id).toBe('');
  expect(app.shows('Result')).toBe(true);
});

test('a running process updates separately, with the count and errors on the trailing edge', async () => {
  const app = await reader('turn');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'turn',
        revision: 1,
        row: {
          author: '灭霸',
          model: 'DeepSeek V4.1 Flash 1214',
          role: 'assistant',
          pending: true,
          process: true,
          text: '**Answer**',
        },
      },
    ],
    parts: [
      {
        id: 'turn',
        key: 'process',
        revision: 2,
        part: {
          kind: 'process',
          running: true,
          expanded: true,
          label: '正在处理',
          detail: '105 秒',
          children: ['group:0'],
        },
      },
      {
        id: 'turn',
        key: 'group:0',
        revision: 3,
        part: {
          kind: 'group',
          icon: 'brain',
          label: '思考中',
          detail: '17 次操作',
          running: true,
          expanded: false,
        },
      },
    ],
  });
  expect(app.spanStyle('text:灭霸').fontWeight).toBe(600);
  expect(app.spanStyle('text:DeepSeek V4.1 Flash 1214').color).toBe('#777777ff');
  expect(app.shows('105 秒')).toBe(true);
  expect(app.shows('17 次操作')).toBe(true);
  await app.press('id:nsh-group:0');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'turn',
    action: 'press',
    part: 'group:0',
    revision: 3,
  });
  await patch(app, {
    sequence: 3,
    parts: [
      {
        id: 'turn',
        key: 'group:0',
        revision: 4,
        part: {
          kind: 'group',
          icon: 'brain',
          label: '思考中',
          detail: '17 次操作',
          running: true,
          expanded: true,
          children: ['activity:0', 'activity:1', 'activity:2'],
        },
      },
      {
        id: 'turn',
        key: 'activity:0',
        revision: 5,
        part: { kind: 'activity', label: '已深度思考' },
      },
      {
        id: 'turn',
        key: 'activity:1',
        revision: 6,
        part: { kind: 'activity', label: '搜索文件库', detail: '调用错误', tone: 'danger' },
      },
      {
        id: 'turn',
        key: 'activity:2',
        revision: 7,
        part: { kind: 'activity', label: '运行 JavaScript' },
      },
    ],
  });
  expect(app.shows('已深度思考')).toBe(true);
  expect(app.spanStyle('text:搜索文件库').color).toBe('#ee3333ff');
  expect(app.spanStyle('text:调用错误').color).toBe('#ee3333ff');
  expect(app.spanStyle('text:运行 JavaScript').color).toBe('#777777ff');
  const error = app.layout('id:nsh-activity:1')!;
  const detail = app.layout('id:nsh-status-activity:1')!;
  expect(error.height).toBe(40);
  expect(Math.abs(error.x + error.width - detail.x - detail.width) < 1).toBe(true);
  await app.press('id:nsh-activity:1');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'turn',
    action: 'press',
    part: 'activity:1',
    revision: 6,
  });
  await patch(app, {
    sequence: 4,
    parts: [
      {
        id: 'turn',
        key: 'process',
        revision: 8,
        part: { kind: 'process', expanded: false, label: '17 个工具调用', detail: '106 秒' },
      },
    ],
  });
  expect(app.shows('17 个工具调用')).toBe(true);
  expect(app.shows('调用错误')).toBe(false);
  expect(app.shows('Answer')).toBe(true);
  await app.press('id:nsh-process');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'turn',
    action: 'press',
    part: 'process',
    revision: 8,
  });
});

test('appearance updates reach the header, message, usage, quote and errors in place', async () => {
  const app = await reader('q', 'a');
  const tile =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await patch(app, {
    sequence: 2,
    rows: [
      { id: 'q', revision: 1, row: { role: 'user', text: '继续', quote: 'Quoted' } },
      {
        id: 'a',
        revision: 2,
        row: {
          role: 'assistant',
          author: 'Cherry',
          model: 'Model',
          text: 'Reply',
          status: 'Failed',
          failed: true,
          sources: true,
        },
      },
    ],
    parts: [
      { id: 'a', revision: 3, key: 'author', part: { kind: 'avatar', label: '', thumbnail: tile } },
      { id: 'a', revision: 4, key: 'model', part: { kind: 'avatar', label: '', thumbnail: tile } },
      { id: 'a', revision: 5, key: 'sources', part: { kind: 'source', label: '2 sources' } },
      {
        id: 'a',
        revision: 6,
        key: 'usage',
        part: { kind: 'usage', label: 'Usage', detail: '123 tokens' },
      },
    ],
  });
  expect(app.layout('id:nsh-avatar')!.width).toBe(24);
  expect(app.layout('id:nsh-model')!.width).toBe(14);
  expect(app.shows('2 sources')).toBe(true);
  expect(app.shows('123 tokens')).toBe(true);
  await patch(app, {
    sequence: 3,
    appearance: {
      ...appearance,
      foreground: '#ffffff',
      muted: '#bbbbbb',
      fontSize: 20,
      captionSize: 16,
      errorText: '#ff9898',
    },
  });
  expect(app.spanStyle('text:继续').fontSize).toBe(20);
  expect(app.spanStyle('text:Quoted').fontSize).toBe(16);
  expect(app.spanStyle('text:Failed').color).toBe('#ff9898ff');
  await app.press('label:Usage');
  expect(events(app).findLast((e) => e.kind === 'action')).toEqual({
    kind: 'action',
    id: 'a',
    action: 'press',
    part: 'usage',
    revision: 6,
  });
});

test('keeps branch, original, and translated actions on the same reply revision', async () => {
  const app = await reader('a');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 7,
        row: {
          role: 'assistant',
          text: 'Original',
          author: 'Cherry',
          model: 'Model B',
          page: {
            countLabel: '2 / 2',
            pageLabel: 'Page two',
            previousLabel: 'Previous',
            nextLabel: 'Next',
            hasPrevious: true,
            hasNext: false,
          },
          buttons: [{ id: 'copy', label: 'Copy answer', icon: 'copy' }],
          translation: {
            text: '译文',
            action: { id: 'translation-copy', label: 'Copy translation', icon: 'copy' },
            hide: { id: 'translation-hide', label: 'Hide translation', icon: 'close' },
            language: { label: 'Language', items: [{ id: 'fr', label: 'French' }] },
          },
        },
      },
    ],
  });
  await expect(app.press('label:Next')).rejects.toMatchObject({ code: 'ERR_NSH_TEST_DISABLED' });
  for (const label of ['Previous', 'Copy answer', 'Copy translation'])
    await app.press('label:' + label);
  await app.press('id:nsh-action-translate');
  await app.press('French');
  await app.press('label:Hide translation');
  expect(
    events(app)
      .filter((e) => e.kind === 'action')
      .map((e) => [e.id, e.revision, e.action]),
  ).toEqual([
    ['a', 7, 'previous'],
    ['a', 7, 'copy'],
    ['a', 7, 'translation-copy'],
    ['a', 7, 'fr'],
    ['a', 7, 'translation-hide'],
  ]);
});

test('lays out an assistant document with the shared name and category', async () => {
  const app = await reader('a');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 1,
        row: { role: 'assistant', text: 'Attached', files: ['name.v2.pdf'] },
      },
    ],
    parts: [
      {
        id: 'a',
        revision: 4,
        key: 'file:0',
        part: { kind: 'file', label: 'name.v2.pdf', category: '文档', extension: 'PDF' },
      },
    ],
  });
  expect(app.shows('name.v2')).toBe(true);
  expect(app.shows('文档 · PDF')).toBe(true);
  expect(app.layout('label:name.v2.pdf')?.height).toBe(64);
  await app.press('文档 · PDF');
  expect(events(app).findLast((e) => e.kind === 'action')?.part).toBe('file:0');
});

test('an input reason gives way to the original error summary and its detail action', async () => {
  const app = await reader('a');
  await patch(app, {
    sequence: 2,
    rows: [
      {
        id: 'a',
        revision: 1,
        row: { role: 'assistant', text: '', pending: true, waiting: true, status: 'Waiting' },
      },
    ],
    parts: [
      { id: 'a', key: 'input', revision: 2, part: { kind: 'pending', label: 'Reading image' } },
    ],
  });
  expect(app.shows('Reading image')).toBe(true);
  await patch(app, {
    sequence: 3,
    rows: [
      {
        id: 'a',
        revision: 3,
        row: { role: 'assistant', text: 'Partial', failed: true, status: 'Failure' },
      },
    ],
    parts: [
      { id: 'a', key: 'input', revision: 4 },
      {
        id: 'a',
        key: 'failure',
        revision: 5,
        part: { kind: 'error', label: 'Failed', detail: 'Check settings' },
      },
    ],
  });
  expect(app.shows('Reading image')).toBe(false);
  expect(app.shows('Partial')).toBe(true);
  expect(app.spanStyle('text:Check settings').color).toBe('#bb0000ff');
  await app.press('Failed');
  expect(events(app).findLast((e) => e.kind === 'action')).toMatchObject({
    id: 'a',
    part: 'failure',
    revision: 5,
    action: 'press',
  });
});
