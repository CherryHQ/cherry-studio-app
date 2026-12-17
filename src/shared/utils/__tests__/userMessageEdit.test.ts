import type { AgentMessagePart } from '@/shared/contracts/agent';
import {
  appendMessageEditRevision,
  MAX_MESSAGE_EDIT_HISTORY,
  readMessageEditHistory,
} from '@/shared/data/types/messageEditHistory';

import {
  buildEditedUserInput,
  extractUserMessageEditableText,
  remapUserMessageTextParts,
  userMessageEditSnapshot,
} from '../userMessageEdit';

describe('messageEditHistory', () => {
  test('appends revisions chronologically and enforces bounded retention', () => {
    let history = appendMessageEditRevision(undefined, { text: 'v0', editedAt: 100 });
    history = appendMessageEditRevision(history, { text: 'v1', editedAt: 200 });
    expect(history).toEqual([
      { revision: 0, text: 'v0', editedAt: 100 },
      { revision: 1, text: 'v1', editedAt: 200 },
    ]);

    let capped = history;
    for (let index = 2; index <= MAX_MESSAGE_EDIT_HISTORY + 4; index += 1) {
      capped = appendMessageEditRevision(capped, { text: `v${index}`, editedAt: index * 100 });
    }
    expect(capped).toHaveLength(MAX_MESSAGE_EDIT_HISTORY);
    expect(capped[0]).toEqual({ revision: 0, text: 'v0', editedAt: 100 });
    expect(capped[1]).toEqual({ revision: 6, text: 'v6', editedAt: 600 });
    expect(capped.at(-1)).toEqual({
      revision: MAX_MESSAGE_EDIT_HISTORY + 4,
      text: `v${MAX_MESSAGE_EDIT_HISTORY + 4}`,
      editedAt: (MAX_MESSAGE_EDIT_HISTORY + 4) * 100,
    });
  });

  test('ignores malformed stored edit history without throwing', () => {
    expect(readMessageEditHistory(undefined)).toBeUndefined();
    expect(readMessageEditHistory([])).toBeUndefined();
    expect(readMessageEditHistory([{ revision: 0, text: '', editedAt: 100 }])).toBeUndefined();
    expect(readMessageEditHistory([{ revision: 0, text: 'ok', editedAt: -1 }])).toBeUndefined();
    expect(
      readMessageEditHistory([{ revision: 0, text: 'ok', editedAt: 100, extra: true }]),
    ).toBeUndefined();
    expect(readMessageEditHistory([{ revision: 0, text: 'ok', editedAt: 100 }])).toEqual([
      { revision: 0, text: 'ok', editedAt: 100 },
    ]);
  });
});

describe('userMessageEdit', () => {
  test('extracts canonical editable user text across multiple text parts', () => {
    const parts: AgentMessagePart[] = [
      { id: 't-1', type: 'text', text: '  First paragraph  ', state: 'done' },
      {
        id: 'f-1',
        type: 'file',
        fileEntryId: 'file-1',
        mediaType: 'image/png',
        filename: 'shot.png',
        purpose: 'input-attachment',
      },
      { id: 't-2', type: 'text', text: '   ', state: 'done' },
      { id: 't-3', type: 'text', text: 'Second paragraph', state: 'done' },
    ];

    expect(extractUserMessageEditableText(parts)).toBe('First paragraph\n\nSecond paragraph');
  });

  test('remaps surviving inline references and keeps attachments intact on in-place edit', () => {
    const parts: AgentMessagePart[] = [
      {
        id: 'user-text-1',
        type: 'text',
        text: 'Use @Search and @Calendar for today',
        pluginReferences: [
          { type: 'plugin', pluginId: 'search', label: '@Search', offset: 4 },
          { type: 'plugin', pluginId: 'calendar', label: '@Calendar', offset: 16 },
        ],
        skillAction: 'create',
        state: 'done',
      },
      {
        id: 'file-part-1',
        type: 'file',
        fileEntryId: 'entry-1',
        mediaType: 'application/pdf',
        filename: 'notes.pdf',
        purpose: 'input-attachment',
      },
    ];

    const updated = remapUserMessageTextParts(parts, 'Please check @Calendar first');
    expect(updated).toEqual([
      {
        id: 'user-text-1',
        type: 'text',
        text: 'Please check @Calendar first',
        pluginReferences: [
          { type: 'plugin', pluginId: 'calendar', label: '@Calendar', offset: 13 },
        ],
        skillAction: 'create',
        state: 'done',
      },
      parts[1],
    ]);
  });

  test('keeps the selected quote identity even when labels coincide with other references', () => {
    const quote = {
      id: 'kept',
      sourceMessageId: '00000000-0000-7000-8000-000000000002',
      text: 'Full second selection',
      reference: { label: '“@Search…”', offset: 2 },
    };
    const quoteAuthor = { role: 'assistant' as const, name: 'Agent' };
    const parts: AgentMessagePart[] = [
      {
        type: 'text',
        id: 't',
        state: 'done',
        text: '  “@Search…” @Search [cite:1]',
        quotes: [quote],
        quoteAuthor,
        pluginReferences: [{ type: 'plugin', pluginId: 'search', label: '@Search', offset: 13 }],
      },
    ];
    const moved = { ...quote, reference: { label: quote.reference.label, offset: 0 } };
    const quoteFields = { quotes: [moved], quoteAuthor };
    expect(userMessageEditSnapshot(parts)).toEqual({
      text: '“@Search…” @Search [cite:1]',
      quoteFields,
    });
    expect(remapUserMessageTextParts(parts, '“@Search…”', quoteFields)).toEqual([
      { id: 't', type: 'text', text: '“@Search…”', state: 'done', ...quoteFields },
    ]);
    expect(buildEditedUserInput(parts, 'Plain text', {})).toEqual([
      { type: 'text', text: 'Plain text' },
    ]);
  });

  test('buildEditedUserInput keeps surviving quotes and attachments for sibling resend', () => {
    const quote = {
      id: 'q-1',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: 'Quoted paragraph',
    };
    const parts: AgentMessagePart[] = [
      {
        id: 'user-text-1',
        type: 'text',
        text: 'Explain this',
        quotes: [quote],
        quoteAuthor: { role: 'assistant', name: 'Assistant' },
        state: 'done',
      },
      {
        id: 'file-part-1',
        type: 'file',
        fileEntryId: 'entry-2',
        mediaType: 'image/png',
        filename: 'chart.png',
        purpose: 'input-attachment',
      },
    ];

    expect(buildEditedUserInput(parts, 'Explain this briefly')).toEqual([
      {
        type: 'text',
        text: 'Explain this briefly',
        quotes: [quote],
        quoteAuthor: { role: 'assistant', name: 'Assistant' },
      },
      {
        type: 'file',
        fileEntryId: 'entry-2',
        mediaType: 'image/png',
        filename: 'chart.png',
      },
    ]);
  });
});
