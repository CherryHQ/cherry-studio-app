import type { MessageListItem } from '@/frontend/components/Message';
import type { Translate } from '@/frontend/i18n';
import { formatForLocale } from '@/frontend/i18n/format';

import { nshMessageContent } from '../nshRows';

jest.mock('@/frontend/components/Message', () => ({ getBuiltInToolDisplay: () => undefined }));

const t = ((key: string) => key) as Translate;
const format = formatForLocale('en-US');
const row = (message: Partial<MessageListItem>) =>
  nshMessageContent(
    { id: 'a', role: 'assistant', status: 'success', data: {}, ...message },
    { showsTimestamp: false, showsDisclaimer: false },
    t,
    format,
  ).row;

test('user Markdown remains plain text and only assistant Markdown streams', () => {
  const data = { parts: [{ type: 'text' as const, text: '**hello**' }] };
  expect(row({ role: 'user', data })).toMatchObject({ role: 'user', text: '**hello**' });
  expect(row({ data, status: 'pending' })).toMatchObject({
    role: 'assistant',
    pending: true,
    text: '**hello**',
  });
  expect(row({ status: 'pending' }).status).toBe('chat.message.waitingForResponse');
  expect(row({ status: 'paused' }).status).toBe('chat.message.stopped');
});

test('a scheduled delivery without user text is a marker with no question actions', () => {
  const content = row({
    role: 'user',
    data: {
      parts: [
        {
          type: 'data-scheduled-run-report',
          data: {
            taskId: 'task',
            runId: 'run',
            firedAt: '2026-01-01T00:00:00Z',
            taskName: 'Report',
          },
        },
      ],
    },
  });
  expect(content).toEqual({ role: 'system', text: '', steps: ['chat.scheduledTaskMarker.named'] });
});

test('only visible tool labels, code, attachments and result text cross the bridge', () => {
  const content = row({
    data: {
      parts: [
        { type: 'reasoning', text: 'hidden reasoning', state: 'done' },
        {
          type: 'dynamic-tool',
          toolName: 'read',
          toolCallId: 'secret-call',
          state: 'output-available',
          input: { hidden: 'private argument' },
          output: 'private result',
        },
        { type: 'data-code', data: { language: 'ts', content: 'const a = 1' } },
        {
          type: 'data-compact',
          data: { content: 'Short recap', compactedContent: 'private context' },
        },
        {
          type: 'file',
          mediaType: 'image/png',
          filename: 'picture.png',
          url: 'file:///private/doc.png',
        },
        { type: 'text', text: '**Done**' },
      ],
    },
  });
  expect(content.text).toContain('**Done**');
  expect(content.text).toContain('const a = 1');
  expect(content.text).toContain('Short recap');
  expect(content.steps).toContain('chat.reasoningStatus.thought');
  expect(content.steps).toContain('chat.builtinTool.file.read');
  expect(content.files).toEqual(['picture.png']);
  expect(JSON.stringify(content)).not.toMatch(/private|hidden|secret-call/);
});

test('renders the read-only card result with surrounding prose, including on a connected chat', () => {
  const text =
    'Intro\n\n~~~openui-lang\nroot = Card("Travel", [total])\ntotal = Metric("Price",900)\n~~~\n\nAfter';
  for (const agentSessionId of ['local', undefined]) {
    const content = row({ agentSessionId, data: { parts: [{ type: 'text', text }] } });
    expect(content.text).toContain('Intro');
    expect(content.text).toContain('Travel');
    expect(content.text).toContain('After');
    expect(content.text).not.toMatch(/openui-lang|root = Card/);
  }
});

test('preserves partial output during a failure without forwarding raw errors', () => {
  const content = row({
    status: 'error',
    data: {
      parts: [
        { type: 'text', text: 'Before failure' },
        { type: 'data-error', data: { name: 'NetworkError', message: 'private error detail' } },
      ],
    },
  });
  expect(content.failed).toBe(true);
  expect(content.status).toBeTruthy();
  expect(JSON.stringify(content)).toContain('Before failure');
  expect(JSON.stringify(content)).not.toContain('private error detail');
});

test('only settled local answer slots request interactive bindings, preserving text and separate identities', () => {
  const text =
    'Before\n\n~~~openui-lang\nroot = Card("First",[Metric("Total",3)])\n~~~\n\nBetween\n\n~~~openui-lang\nroot = Card("Second",[Metric("Sum",4)])\n~~~\n\nAfter';
  const build = (session?: string, status: MessageListItem['status'] = 'success') =>
    nshMessageContent(
      { id: 'a', role: 'assistant', status, data: { parts: [{ type: 'text', text }] } },
      { showsTimestamp: false, showsDisclaimer: false },
      t,
      format,
      session,
    );
  const { row, cards } = build('local');
  expect(cards).toHaveLength(2);
  expect(cards![0].scope).not.toBe(cards![1].scope);
  expect(row.sections?.map((item) => (typeof item === 'string' ? item.trim() : item.key))).toEqual([
    'Before',
    'card:0',
    'Between',
    'card:1',
    'After',
  ]);
  expect(JSON.stringify(row)).not.toMatch(/openui-lang|root = Card/);
  expect(build().cards).toHaveLength(0);
  expect(build('local', 'pending').cards).toHaveLength(0);
});

test.each(['user', 'assistant'] as const)(
  'keeps %s resource identities outside the reader',
  (role) => {
    const { row, attachments } = nshMessageContent(
      {
        id: 'a',
        role,
        status: 'success',
        data: {
          parts: [
            {
              type: 'file',
              mediaType: 'image/png',
              filename: 'photo.png',
              url: 'file:///private/photo.png',
              providerMetadata: { cherry: { fileEntryId: 'opaque' } },
            },
          ],
        },
      },
      { showsTimestamp: false, showsDisclaimer: false },
      t,
      format,
    );
    expect(attachments?.[0]).toMatchObject({ entryId: 'opaque', name: 'photo.png' });
    expect(JSON.stringify(row)).not.toMatch(/opaque|private/);
  },
);
