import { convertConversation } from '../conversation';
import { parseHistory } from '../historyFormats';

function node(parent: string | null, role: string, body: string, hidden = false) {
  return {
    parent,
    message: {
      author: { role },
      content: { content_type: 'text', parts: [body] },
      metadata: { is_visually_hidden_from_conversation: hidden },
    },
  };
}

test('keeps both ChatGPT replies and selects the visible ancestor of a hidden current node', () => {
  const { source, id, conversation } = parseHistory({
    conversation_id: 'history',
    title: 'Branches',
    create_time: 1_700_000_000,
    current_node: 'hidden',
    mapping: {
      root: { parent: null, message: null },
      first: node('tool', 'assistant', 'Chosen answer'),
      query: node('root', 'user', 'Which one?'),
      tool: node('query', 'tool', 'external tool output'),
      hidden: node('first', 'assistant', 'private instructions', true),
      other: node('query', 'assistant', 'Other answer'),
      system: node('other', 'system', 'external instructions'),
    },
  });
  expect(source).toBe('chatgpt');
  expect(id).toBe('history');
  expect(conversation.createdAt).toBe(1_700_000_000_000);
  expect(conversation.omittedParts).toBe(1);
  let nextId = 0;
  const { session, batches } = convertConversation(conversation, {
    agentId: 'agent',
    now: 0,
    createId: () => String(++nextId),
    image: () => undefined,
  });
  const messages = [...batches].flatMap((batch) => batch.messages);
  expect(messages.map((m) => m.searchableText)).toEqual([
    'Which one?',
    'Chosen answer',
    'Other answer',
  ]);
  expect(session.activeNodeId).toBe(messages[1].id);
  for (const answer of messages.slice(1)) {
    expect(answer.parentId).toBe(messages[0].id);
    expect(answer.replyId).toBe(messages[0].id);
    expect(answer.turnId).toBe(messages[0].turnId);
    expect(answer.modelId).toBeNull();
  }
});

test('identifies DeepSeek and ChatGPT by message structure even with the same history filename', () => {
  const mapping = { a: { message: { role: 'USER', content: 'Legacy' } } };
  expect(parseHistory({ mapping }).source).toBe('deepseek');
  const user = node(null, 'user', 'Hello');
  expect(parseHistory({ mapping: { a: user } }).source).toBe('chatgpt');
  expect(() => parseHistory({ mapping: { a: {} } })).toThrow();
});

test('retains one attachment name per referenced file and strips ChatGPT inline metadata', () => {
  const { conversation } = parseHistory({
    mapping: {
      user: {
        message: {
          author: { role: 'user' },
          metadata: { attachments: [{ id: 'asset', name: 'image.png' }] },
          content: {
            content_type: 'multimodal_text',
            parts: [
              'Read \uE200entity\uE202["book","Title"]\uE201\uE200cite\uE202ref\uE201',
              { asset_pointer: 'file-service://asset' },
            ],
          },
        },
      },
    },
  });
  expect(conversation.messages[0].parts).toEqual([
    { type: 'text', text: 'Read Title' },
    { type: 'attachment', name: 'image.png' },
  ]);
});

test('Claude flat history prefers content blocks and preserves indentation, time and missing files', () => {
  const { source, id, conversation } = parseHistory({
    name: 'Example',
    uuid: 'session',
    chat_messages: [
      { uuid: 'q', sender: 'human', text: 'Hi', attachments: [{ file_name: 'doc.pdf' }] },
      {
        uuid: 'a',
        sender: 'assistant',
        created_at: '2026-01-05T00:00:00Z',
        text: 'duplicated flat answer',
        content: [
          { type: 'thinking', thinking: 'Consider' },
          { type: 'tool_use', input: { value: 'ignored' } },
          { type: 'text', text: '    indented\n' },
        ],
      },
      { uuid: 'next', sender: 'human', text: 'Second turn' },
    ],
  });
  expect(source).toBe('claude');
  expect(id).toBe('session');
  expect(conversation.messages.map((m) => m.parentId)).toEqual([null, 'q', 'a']);
  expect(conversation.messages[0].parts.at(-1)).toEqual({ type: 'attachment', name: 'doc.pdf' });
  expect(conversation.messages[1].createdAt).toBe(Date.parse('2026-01-05T00:00:00Z'));
  expect(conversation.messages[1].parts).toEqual([
    { type: 'reasoning', text: 'Consider' },
    { type: 'text', text: '    indented\n' },
  ]);
  expect(conversation.omittedParts).toBe(1);
});

test('Claude explicit roots remain separate and sibling answers never merge', () => {
  const { conversation } = parseHistory({
    uuid: 's',
    current_leaf_message_uuid: 'a',
    chat_messages: [
      { uuid: 'q', parent_message_uuid: null, sender: 'human', text: 'Q' },
      { uuid: 'a', parent_message_uuid: 'q', sender: 'assistant', text: 'A' },
      { uuid: 'b', parent_message_uuid: 'q', sender: 'assistant', text: 'B' },
      { uuid: 'q2', parent_message_uuid: null, sender: 'human', text: 'Q2' },
    ],
  });
  expect(conversation.selectedId).toBe('a');
  expect(conversation.messages.map((m) => m.parentId)).toEqual([null, 'q', 'q', null]);
});

test('rejects cycles and duplicate identifiers instead of assigning unrelated parents', () => {
  expect(() =>
    parseHistory({
      mapping: {
        a: node('b', 'user', 'A'),
        b: node('a', 'assistant', 'B'),
      },
    }),
  ).toThrow();
  const entry = { uuid: 'same', sender: 'human', text: 'Hi' };
  expect(() => parseHistory({ uuid: 's', chat_messages: [entry, entry] })).toThrow();
});

test('walks a long reverse-ordered parent chain without recursion', () => {
  const mapping: Record<string, unknown> = {};
  for (let i = 12_000; i > 0; i--) mapping[i + 'n'] = { parent: i - 1 + 'n', message: null };
  mapping['0n'] = node(null, 'user', 'Root');
  const { conversation } = parseHistory({ mapping, current_node: '12000n' });
  expect(conversation.selectedId).toBe('0n');
  expect(conversation.messages).toHaveLength(1);
});

test('converts a long session in bounded batches without resetting positions, turns or the selected node', () => {
  const chat_messages = Array.from({ length: 83 }, (_, i) => ({
    uuid: 'm' + i,
    sender: i % 2 === 0 ? 'human' : 'assistant',
    text: 'message ' + i,
  }));
  const { conversation } = parseHistory({
    uuid: 's',
    chat_messages,
    current_leaf_message_uuid: 'm79',
  });
  let next = 0;
  const result = convertConversation(conversation, {
    agentId: 'a',
    image: () => undefined,
    createId: () => String(++next),
    now: 0,
  });
  const batches = [...result.batches];
  expect(batches.map((batch) => batch.messages.length)).toEqual([40, 40, 3]);
  const last = batches[1].messages[39];
  expect(result.session.activeNodeId).toBe(last.id);
  expect(batches[2].messages[0]).toMatchObject({ pos: 81, parentId: last.id });
  expect(batches[2].messages[1].turnId).toBe(batches[2].messages[0].turnId);
});
