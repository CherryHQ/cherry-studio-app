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
} from '../userMessageEdit';

describe('messageEditHistory', () => {
  test('appends revisions chronologically and enforces bounded retention', () => {
    let history = appendMessageEditRevision(undefined, { text: 'v0', editedAt: 100 });
    history = appendMessageEditRevision(history, { text: 'v1', editedAt: 200 });
    expect(history).toEqual([
      { text: 'v0', editedAt: 100 },
      { text: 'v1', editedAt: 200 },
    ]);

    let capped = history;
    for (let index = 2; index <= MAX_MESSAGE_EDIT_HISTORY + 4; index += 1) {
      capped = appendMessageEditRevision(capped, { text: `v${index}`, editedAt: index * 100 });
    }
    expect(capped).toHaveLength(MAX_MESSAGE_EDIT_HISTORY);
    expect(capped[0]).toEqual({ text: 'v5', editedAt: 500 });
    expect(capped.at(-1)).toEqual({
      text: `v${MAX_MESSAGE_EDIT_HISTORY + 4}`,
      editedAt: (MAX_MESSAGE_EDIT_HISTORY + 4) * 100,
    });
  });

  test('ignores malformed stored edit history without throwing', () => {
    expect(readMessageEditHistory(undefined)).toBeUndefined();
    expect(readMessageEditHistory([])).toBeUndefined();
    expect(readMessageEditHistory([{ text: '', editedAt: 100 }])).toBeUndefined();
    expect(readMessageEditHistory([{ text: 'ok', editedAt: -1 }])).toBeUndefined();
    expect(readMessageEditHistory([{ text: 'ok', editedAt: 100, extra: true }])).toBeUndefined();
    expect(readMessageEditHistory([{ text: 'ok', editedAt: 100 }])).toEqual([
      { text: 'ok', editedAt: 100 },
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
          { id: 'search', label: '@Search', offset: 4 },
          { id: 'calendar', label: '@Calendar', offset: 16 },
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
        pluginReferences: [{ id: 'calendar', label: '@Calendar', offset: 13 }],
        skillAction: 'create',
        state: 'done',
      },
      parts[1],
    ]);
  });

  test('buildEditedUserInput keeps surviving quotes and attachments for sibling resend', () => {
    const parts: AgentMessagePart[] = [
      {
        id: 'user-text-1',
        type: 'text',
        text: 'Explain this',
        quotes: [{ id: 'q-1', text: 'Quoted paragraph' }],
        quoteAuthor: 'Assistant',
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
        quotes: [{ id: 'q-1', text: 'Quoted paragraph' }],
        quoteAuthor: 'Assistant',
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
