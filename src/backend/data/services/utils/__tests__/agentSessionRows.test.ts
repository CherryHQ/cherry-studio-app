import {
  AgentMessagePartSchema,
  AgentSessionViewSchema,
  type AgentMessagePart,
} from '@/shared/contracts/agent';
import { AgentSessionEntitySchema } from '@/shared/data/api/schemas/agentSessions';

import {
  toAgentMessageView,
  toAgentSessionEntity,
  toAgentSessionView,
  toReadableAgentMessageViews,
  type AgentMessageViewRow,
} from '../agentSessionRows';

const quote = {
  id: 'q',
  sourceMessageId: '00000000-0000-7000-8000-000000000001',
  text: 'Snapshot',
};
const carrier = {
  id: 'text',
  type: 'text',
  state: 'done',
  text: 'Question',
  quotes: [quote],
  quoteAuthor: { role: 'assistant' },
};
const readable: AgentMessagePart = {
  id: 'other',
  type: 'text',
  text: 'Readable unrelated text',
  state: 'done',
};
const tool = {
  id: 'tool',
  type: 'dynamic-tool',
  toolCallId: 'call',
  toolRef: { source: 'builtin', capabilityId: 'run_js' },
  toolName: 'run_js',
  title: 'Run JS',
  state: 'output-available',
  output: { value: { ok: true }, artifacts: [] },
} satisfies AgentMessagePart;

test.each([
  { id: 'suggestions', type: 'data-search-suggestions', data: { html: '<p>Search</p>' } },
  { id: 'source', type: 'source-url', sourceId: 'source', url: 'https://example.com' },
  {
    id: 'compaction',
    type: 'data-compaction-anchor',
    data: { status: 'done', phase: 'turn-start' },
  },
  { ...carrier, type: 'text', state: 'done', quoteAuthor: { role: 'assistant' } },
  { id: 'reasoning', type: 'reasoning', text: '', state: 'done', hasText: true },
  { id: 'file', type: 'file', fileEntryId: 'entry', mediaType: 'image/png', purpose: 'artifact' },
  tool,
  {
    id: 'error',
    type: 'data-error',
    data: { code: 'MESSAGE_UNREADABLE', message: 'Unreadable', retryable: false },
  },
] satisfies AgentMessagePart[])('validates the strict $type branch', (part) => {
  expect(AgentMessagePartSchema.parse(part)).toEqual(part);
  expect(AgentMessagePartSchema.safeParse({ ...part, unexpected: true }).success).toBe(false);
});

test('runs the quoted text refinement and rejects an unknown discriminator', () => {
  expect(AgentMessagePartSchema.safeParse({ ...readable, quotes: [quote] }).success).toBe(false);
  expect(
    AgentMessagePartSchema.safeParse({ ...readable, quoteAuthor: carrier.quoteAuthor }).success,
  ).toBe(false);
  const result = AgentMessagePartSchema.safeParse({ ...readable, type: 'unsupported' });
  expect(result.error?.issues).toMatchObject([{ code: 'invalid_union', path: ['type'] }]);
});

test('refines terminal tool outputs and accepts deferred success and error projections', () => {
  const output = {
    $deferredToolResult: {
      sessionId: 'session',
      messageId: 'message',
      partId: 'part',
      toolCallId: 'call',
      byteLength: 42,
    },
    artifacts: [],
  };
  for (const state of ['output-available', 'error']) {
    const deferred = { ...tool, state, output };
    expect(AgentMessagePartSchema.parse(deferred)).toEqual(deferred);
    const invalid = AgentMessagePartSchema.safeParse({ ...tool, state, output: {} });
    expect(invalid.error?.issues).toMatchObject([{ code: 'custom', path: ['output'] }]);
  }
  expect(AgentMessagePartSchema.safeParse({ ...tool, state: 'denied', output }).success).toBe(
    false,
  );
});

test('parses a session entity once and omits internal persistence fields', () => {
  const session = {
    id: 'session',
    agentId: 'agent',
    name: 'Conversation',
    model: null,
    isNameManuallyEdited: false,
    workspaceFolderId: null,
    forkBoundaryMessageId: null,
    forkedFromSessionId: null,
    activeNodeId: null,
    runtimeRevision: 0,
    createdAt: 1,
    updatedAt: 2,
    lastActivityAt: 3,
    lastPos: 4,
    rootSessionId: 'session',
    familyLastActivityAt: 5,
  };
  const expected = toAgentSessionView(session);
  const parseView = jest.spyOn(AgentSessionViewSchema, 'parse');
  const parseEntity = jest.spyOn(AgentSessionEntitySchema, 'parse');
  try {
    expect(toAgentSessionEntity(session)).toEqual({
      ...expected,
      lastActivityAt: '1970-01-01T00:00:00.003Z',
    });
    expect(parseEntity).toHaveBeenCalledTimes(1);
    expect(parseView).not.toHaveBeenCalled();
  } finally {
    parseEntity.mockRestore();
    parseView.mockRestore();
  }
});

function row(parts: unknown[], role = 'user'): AgentMessageViewRow {
  return {
    id: 'u',
    sessionId: 's',
    parentId: null,
    siblingsGroupId: 0,
    turnId: 't',
    role,
    status: 'success',
    data: {},
    parts,
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
    createdAt: 1,
    updatedAt: 1,
  } as AgentMessageViewRow;
}
test.each([
  row([carrier, { ...carrier, id: 'second' }, readable]),
  row([carrier, readable], 'assistant'),
  row([carrier, readable], 'system'),
  row([readable, carrier]),
  row([{ ...carrier, type: 'reasoning' }, readable]),
])(
  'strict replay rejects contextual corruption while display isolates all offending carriers %#',
  (value) => {
    const before = JSON.stringify(value);
    expect(() => toAgentMessageView(value)).toThrow();
    const display = toReadableAgentMessageViews([value]);
    expect(display).toHaveLength(1);
    expect(display[0].parts.filter((part) => part.type === 'text')).toEqual([readable]);
    expect(display[0].parts.filter((part) => part.type === 'data-error')).toHaveLength(
      value.parts.length - 1,
    );
    expect(JSON.stringify(value)).toBe(before);
  },
);
test('old rows and complete quoted rows remain readable without recovery', () => {
  expect(toAgentMessageView(row([readable])).parts).toEqual([readable]);
  expect(toAgentMessageView(row([carrier])).parts).toEqual([carrier]);
});
