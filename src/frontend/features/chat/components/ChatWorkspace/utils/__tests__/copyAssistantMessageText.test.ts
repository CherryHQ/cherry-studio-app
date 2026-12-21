import type { CherryMessagePart } from '@/shared/data/types/message';

import {
  copyAssistantMessageText,
  hasCopyableAssistantMessageText,
} from '../copyAssistantMessageText';

describe('copyAssistantMessageText', () => {
  test('projects only visible copyable assistant content', () => {
    const parts = [
      { text: '  Answer  ', type: 'text' },
      {
        data: { content: 'const answer = 42', language: 'ts' },
        type: 'data-code',
      },
      {
        data: {
          compactedContent: 'HIDDEN ORIGINAL CONTEXT',
          content: 'Visible summary',
        },
        type: 'data-compact',
      },
      {
        data: { content: 'Translated answer', targetLanguage: 'en' },
        type: 'data-translation',
      },
      {
        data: { message: 'Request failed', name: 'NetworkError' },
        type: 'data-error',
      },
      { state: 'done', text: 'Private reasoning', type: 'reasoning' },
      {
        filename: 'photo.png',
        mediaType: 'image/png',
        type: 'file',
        url: 'file:///photo.png',
      },
      {
        input: {},
        output: 'Tool output',
        state: 'output-available',
        toolCallId: 'tool-1',
        type: 'tool-example',
      } as unknown as CherryMessagePart,
    ] satisfies CherryMessagePart[];

    expect(parts.map((part) => hasCopyableAssistantMessageText([part]))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(copyAssistantMessageText(parts)).toBe(
      [
        'Answer',
        '```ts\nconst answer = 42\n```',
        'Visible summary',
        'Translated answer',
        'Request failed',
      ].join('\n\n'),
    );
    expect(copyAssistantMessageText(parts)).not.toContain('HIDDEN ORIGINAL CONTEXT');
    expect(copyAssistantMessageText(parts)).not.toContain('Private reasoning');
    expect(copyAssistantMessageText(parts)).not.toContain('Tool output');
  });

  test('returns an empty string when no visible copyable content exists', () => {
    expect(copyAssistantMessageText([{ text: '   ', type: 'text' }])).toBe('');
    expect(
      hasCopyableAssistantMessageText([
        { text: ' \t', type: 'text' },
        { data: { content: ' ', compactedContent: 'Private' }, type: 'data-compact' },
        { data: { content: '\n', targetLanguage: 'en' }, type: 'data-translation' },
        { data: { message: ' ' }, type: 'data-error' },
      ]),
    ).toBe(false);
    expect(
      hasCopyableAssistantMessageText([
        { data: { content: '', language: 'ts' }, type: 'data-code' },
      ]),
    ).toBe(true);
  });

  test.each([
    ['Answer [cite:xxxxxxxx-1] [cite:missing].', 'Answer.'],
    ['Answer [cite: missing, cite:other-2, ].', 'Answer.'],
    ['Answer \uE200cite\uE202missing\uE202other-2\uE201.', 'Answer.'],
    ['Answer \uE200cite\uE202missing', 'Answer'],
    ['Answer [cite:f0d3a345-1, 2418b905-', 'Answer'],
    ['Answer [cite:f0d3a345-\n', 'Answer'],
    ['cite:f0d3a345-1][cite:2418b905-', ''],
  ])(
    'strips unresolved citations from raw text %j when no sources are available',
    (text, expected) => {
      expect(copyAssistantMessageText([{ type: 'text', text }])).toBe(expected);
    },
  );

  test('keeps confirmed numbering and code examples while stripping unresolved citations', () => {
    expect(
      copyAssistantMessageText(
        [
          {
            type: 'text',
            text: 'Answer [cite:earlier] `[cite:earlier]` [cite:missing] \uE200cite\uE202missing\uE201. Use cite:example.',
          },
        ],
        [{ id: 'earlier', title: 'Source', url: 'https://example.com' }],
      ),
    ).toBe('Answer [1] `[cite:earlier]`. Use cite:example.');
  });

  test('leaves literal markers in fenced, inline, and data-code examples', () => {
    const text = 'Use `[cite:demo]`:\n\n```txt\n[cite:demo]\n```\n\nAnswer [cite:missing].';
    expect(
      copyAssistantMessageText([
        { type: 'text', text },
        { type: 'text', text: '\uE200cite\uE202missing\uE201' },
        { type: 'data-code', data: { content: '[cite:demo]', language: 'txt' } },
      ]),
    ).toBe('Use `[cite:demo]`:\n\n```txt\n[cite:demo]\n```\n\nAnswer.\n\n```txt\n[cite:demo]\n```');
  });
});
