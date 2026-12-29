import type {
  Api,
  AssistantMessage,
  Message,
  Model,
  ToolResultMessage,
} from '@earendil-works/pi-ai';
import {
  AssistantEntry,
  CompactionEntry,
  ResetEntry,
  ToolResultEntry,
  UserEntry,
  type EntryDraft,
  type EntryRecord,
} from '@earendil-works/pi-durable';

import { validateRuntimeContextCheckpointCandidate } from '../../../host/contextCheckpoints';
import { formatMessageQuote } from '../../../host/turnRuntimeInput';
import type { RuntimeExecutionRequest } from '../../types';
import { PI_CONTEXT_CHECKPOINT_KIND } from '../piLegacyCheckpoint';
import { emptyAssistantMessage } from '../piStreamEvents';
import {
  createPiContextCheckpoint,
  createPiContextCheckpointFromView,
  createWorkingPiEntries,
  fitWorkingPiEntries,
  isPiContextCheckpointCompatible,
  MAX_PI_CONTEXT_CHECKPOINT_BYTES,
  projectPiContextSummary,
} from '../piWorkingHistory';

const model: Model<Api> = {
  id: 'model',
  provider: 'provider',
  api: 'openai-responses',
  name: 'Model',
  baseUrl: '',
  contextWindow: 32768,
  maxTokens: 4096,
  input: ['text'],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function request(): RuntimeExecutionRequest {
  return {
    sessionId: 'session',
    turnId: 'new-turn',
    model: { providerId: 'provider', modelId: 'model' },
    instructions: 'Help the user.',
    input: [{ type: 'text', text: 'New input, not imported.' }],
    history: [
      {
        turnId: 'recent',
        messages: [
          { role: 'user', parts: [{ type: 'text', text: 'Keep the blue theme.' }] },
          { role: 'assistant', parts: [{ type: 'text', text: 'Agreed.' }] },
        ],
      },
    ],
    contextCheckpoint: {
      version: 1,
      anchorTurnId: 'summarized',
      payload: {
        kind: PI_CONTEXT_CHECKPOINT_KIND,
        summary: 'Earlier preferences.',
        tokensBefore: 8000,
      },
    },
    options: {},
    tools: [],
  };
}

describe('Cherry history working-copy import', () => {
  test('round-trips signed active context and imports only the following Cherry tail', () => {
    const signed: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'thinking', thinking: 'Retained thought', thinkingSignature: 'signature' }],
    };
    const input = request();
    input.contextCheckpoint = createPiContextCheckpoint('summarized', [signed]);
    const entries = createWorkingPiEntries(input, model);
    expect(entries[0]).toEqual({ kind: ResetEntry.kind, head: 'self' });
    expect(entries[1]?.model).toEqual([signed]);
    expect(entries[2]?.model?.[0]).toMatchObject({ content: 'Keep the blue theme.' });
    expect(entries).toHaveLength(4);
    signed.content.length = 0;
    expect(entries[1]?.model?.[0]).toMatchObject({
      content: [{ thinkingSignature: 'signature' }],
    });
  });

  test('drops rebuilt nested MCP calls and results when importing a saved context', () => {
    const parent: AssistantMessage = {
      ...emptyAssistantMessage(model),
      api: 'cherry',
      content: [{ type: 'toolCall', id: 'script|fc_script', name: 'codemode', arguments: {} }],
    };
    const nested: AssistantMessage = {
      ...parent,
      content: [{ type: 'toolCall', id: 'script|fc_script/c1', name: 'mcp_lookup', arguments: {} }],
    };
    const parentResult: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: 'script|fc_script',
      toolName: 'codemode',
      content: [{ type: 'text', text: 'Script output' }],
      isError: false,
      timestamp: 0,
    };
    const nestedResult: ToolResultMessage = {
      ...parentResult,
      toolCallId: 'script|fc_script/c1',
      toolName: 'mcp_lookup',
    };
    const input = request();
    input.contextCheckpoint = createPiContextCheckpoint('summarized', [
      parent,
      parentResult,
      nested,
      nestedResult,
    ]);

    const entries = createWorkingPiEntries(input, model);

    expect(entries).toHaveLength(5);
    expect(entries.slice(0, 3)).toEqual([
      { kind: ResetEntry.kind, head: 'self' },
      { kind: AssistantEntry.kind, model: [parent] },
      { kind: ToolResultEntry.kind, model: [parentResult], data: { diagnostics: [] } },
    ]);
    expect(entries[3]?.model?.[0]).toMatchObject({ content: 'Keep the blue theme.' });
  });

  test('persists an empty reset context and rejects oversized checkpoints without trimming history', () => {
    const input = request();
    input.contextCheckpoint = createPiContextCheckpoint('summarized', []);
    expect(createWorkingPiEntries(input, model)[0]).toEqual({
      kind: ResetEntry.kind,
      head: 'self',
    });
    expect(
      createPiContextCheckpoint('summarized', [
        { role: 'user', content: 'x'.repeat(MAX_PI_CONTEXT_CHECKPOINT_BYTES), timestamp: 0 },
      ]),
    ).toBeNull();
    input.contextCheckpoint = null;
    input.history[0].messages[0].parts = [{ type: 'text', text: 'x'.repeat(300_000) }];
    expect(createWorkingPiEntries(input, model)[0]?.model?.[0]).toMatchObject({
      content: 'x'.repeat(300_000),
    });
  });

  test('retains compacted contexts above 256 KiB, strips oversized diagnostics and images, and never drops unsummarized turns', () => {
    // 1. A 400 KiB compacted context (formerly dropped at 256 KiB) persists verbatim and validates.
    const largeTextCheckpoint = createPiContextCheckpoint('summarized', [
      {
        role: 'user',
        content: '<conversation-summary>Earlier turns</conversation-summary>',
        timestamp: 0,
      },
      { role: 'user', content: 'x'.repeat(400 * 1024), timestamp: 1 },
    ]);
    expect(largeTextCheckpoint).not.toBeNull();
    expect(validateRuntimeContextCheckpointCandidate(largeTextCheckpoint)).toEqual({
      checkpoint: largeTextCheckpoint,
      issue: null,
    });

    // 2. Oversized inline image + non-web diagnostic bloat are stripped while keeping signed thinking and summary.
    const withImageAndDiagnostics = createPiContextCheckpoint('summarized', [
      {
        role: 'user',
        content: '<conversation-summary>Earlier turns</conversation-summary>',
        timestamp: 0,
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this photo' },
          { type: 'image', data: 'A'.repeat(1_200_000), mimeType: 'image/jpeg' },
        ],
        timestamp: 1,
      },
      {
        ...emptyAssistantMessage(model),
        content: [
          { type: 'thinking', thinking: 'Retained thought', thinkingSignature: 'sig-1' },
          { type: 'text', text: 'I see a mountain.' },
        ],
        diagnostics: [
          {
            type: 'provider_response_failure',
            timestamp: 1,
            details: { raw: 'd'.repeat(200_000) },
          },
          {
            type: 'cherry.web',
            timestamp: 1,
            details: { version: 1, sources: [], texts: [], failed: false },
          },
        ],
      },
    ]);
    expect(withImageAndDiagnostics).not.toBeNull();
    expect(validateRuntimeContextCheckpointCandidate(withImageAndDiagnostics).issue).toBeNull();
    const serializedWithImage = JSON.stringify(withImageAndDiagnostics);
    expect(serializedWithImage).toContain('Earlier turns');
    expect(serializedWithImage).toContain('sig-1');
    expect(serializedWithImage).toContain('cherry.web');
    expect(serializedWithImage).not.toContain('provider_response_failure');
    expect(serializedWithImage).not.toContain('A'.repeat(1_000));

    // 3. When the retained context still exceeds 1 MiB after stripping non-web diagnostics and
    //    inline images, return null instead of dropping unsummarized turns under the same anchor.
    const oversizedAnchoredTurn = createPiContextCheckpoint('turn-100', [
      {
        role: 'user',
        content: '<conversation-summary>Summary of 8000 messages</conversation-summary>',
        timestamp: 0,
      },
      { role: 'user', content: 'Anchored turn question', timestamp: 1 },
      {
        ...emptyAssistantMessage(model),
        content: [{ type: 'toolCall', id: 'call-big', name: 'read_file', arguments: {} }],
      },
      {
        role: 'toolResult',
        toolCallId: 'call-big',
        toolName: 'read_file',
        content: [{ type: 'text', text: 'z'.repeat(1_200_000) }],
        isError: false,
        timestamp: 2,
      },
      {
        ...emptyAssistantMessage(model),
        content: [{ type: 'text', text: 'Anchored turn answer' }],
      },
    ]);
    expect(oversizedAnchoredTurn).toBeNull();
  });

  test('drops a stale post-compaction contextTokens anchor when full-history rebuild exceeds it', () => {
    const hugePrefix = 'historical context '.repeat(400);
    const fullHistoryEntries = createWorkingPiEntries(
      {
        instructions: 'System',
        input: [{ type: 'text', text: 'Next' }],
        contextCheckpoint: null,
        history: [
          {
            turnId: 'turn-1',
            messages: [
              { role: 'user', parts: [{ type: 'text', text: hugePrefix }] },
              {
                role: 'assistant',
                parts: [{ type: 'text', text: 'Answer' }],
                contextTokens: 50,
              },
            ],
          },
        ],
      },
      model,
    );
    const rebuiltAssistant = fullHistoryEntries.find((entry) => entry.kind === AssistantEntry.kind)
      ?.model?.[0];
    expect(rebuiltAssistant).toMatchObject({
      role: 'assistant',
      usage: { input: 0, totalTokens: 0 },
    });

    const normalEntries = createWorkingPiEntries(
      {
        instructions: 'System',
        input: [{ type: 'text', text: 'Next' }],
        contextCheckpoint: null,
        history: [
          {
            turnId: 'turn-1',
            messages: [
              { role: 'user', parts: [{ type: 'text', text: 'Short question' }] },
              {
                role: 'assistant',
                parts: [{ type: 'text', text: 'Answer' }],
                contextTokens: 200,
              },
            ],
          },
        ],
      },
      model,
    );
    const normalAssistant = normalEntries.find((entry) => entry.kind === AssistantEntry.kind)
      ?.model?.[0];
    expect(normalAssistant).toMatchObject({
      role: 'assistant',
      usage: { input: 200, totalTokens: 200 },
    });
  });

  test('invalidates pre-compaction assistant usage when restoring a compacted checkpoint', () => {
    const preCompactionAssistant: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'text', text: 'Pre-compaction answer' }],
      timestamp: 100,
      usage: {
        ...emptyAssistantMessage(model).usage,
        input: 150_000,
        output: 500,
        totalTokens: 150_500,
      },
    };
    const postCompactionAssistant: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'text', text: 'Post-compaction answer' }],
      timestamp: 300,
      usage: {
        ...emptyAssistantMessage(model).usage,
        input: 8_000,
        output: 200,
        totalTokens: 8_200,
      },
    };
    const checkpoint = createPiContextCheckpoint('turn-2', [
      { role: 'user', content: '<summary>Compact summary</summary>', timestamp: 200 },
      { role: 'user', content: 'Kept recent question', timestamp: 90 },
      preCompactionAssistant,
      { role: 'user', content: 'Post-compaction question', timestamp: 250 },
      postCompactionAssistant,
    ]);
    const entries = createWorkingPiEntries(
      {
        instructions: 'System',
        input: [{ type: 'text', text: 'Next' }],
        history: [],
        contextCheckpoint: checkpoint,
      },
      model,
    );
    const assistants = entries
      .filter((entry) => entry.kind === AssistantEntry.kind)
      .map((entry) => entry.model?.[0]);
    expect(assistants).toEqual([
      expect.objectContaining({
        content: [{ type: 'text', text: 'Pre-compaction answer' }],
        usage: expect.objectContaining({ input: 0, totalTokens: 0 }),
      }),
      expect.objectContaining({
        content: [{ type: 'text', text: 'Post-compaction answer' }],
        usage: expect.objectContaining({ input: 8_000, totalTokens: 8_200 }),
      }),
    ]);
  });

  test('rejects malformed new context payloads instead of importing a truncated transcript', () => {
    const input = request();
    input.contextCheckpoint!.payload = { kind: 'pi-durable-context-v1', messages: [null] };
    expect(() => createWorkingPiEntries(input, model)).toThrow('invalid message');
  });
  test('reuses a saved summary and preserves the original recent tail without admitting new input', () => {
    const entries = createWorkingPiEntries(request(), model);
    expect(entries[0]).toMatchObject({ kind: CompactionEntry.kind, head: 'self' });
    expect(entries[0]?.model?.[0]).toMatchObject({
      content: expect.stringContaining('Earlier preferences.'),
    });
    expect(entries[1]).toMatchObject({
      kind: UserEntry.kind,
      model: [{ content: 'Keep the blue theme.' }],
    });
    expect(entries).toHaveLength(3);
    expect(JSON.stringify(entries)).not.toContain('New input, not imported.');
  });

  test('retains a whole reconstructed turn when a split offset addressed the unavailable native replay', () => {
    const input = request();
    input.contextCheckpoint!.payload = {
      kind: PI_CONTEXT_CHECKPOINT_KIND,
      summary: 'Earlier preferences.',
      tokensBefore: 8000,
      resume: { turnId: 'recent', messageOffset: 1, replayKind: 'pi-turn-replay-v1' },
    };
    const entries = createWorkingPiEntries(input, model);
    expect(entries[1]?.model?.[0]).toMatchObject({ content: 'Keep the blue theme.' });
    expect(entries).toHaveLength(3);
  });

  test('refuses a corrupt summary or a missing split point instead of losing a trimmed prefix', () => {
    const input = request();
    input.contextCheckpoint!.payload = { kind: PI_CONTEXT_CHECKPOINT_KIND, summary: '' };
    expect(() => createWorkingPiEntries(input, model)).toThrow('valid saved context checkpoint');
    input.contextCheckpoint!.payload = {
      kind: PI_CONTEXT_CHECKPOINT_KIND,
      summary: 'Earlier preferences.',
      tokensBefore: 8000,
      resume: { turnId: 'missing-turn', messageOffset: 1 },
    };
    expect(() => createWorkingPiEntries(input, model)).toThrow('split point is missing');
  });
});

test('checkpoint reconstruction leaves already-materialized quote envelopes byte-identical', () => {
  const text = formatMessageQuote('Request', [
    { id: 'q', sourceMessageId: '00000000-0000-7000-8000-000000000001', text: 'Snapshot' },
  ]);
  const input = request();
  input.contextCheckpoint = createPiContextCheckpoint('summarized', [
    { role: 'user', content: text, timestamp: 0 },
  ]);
  const entries = createWorkingPiEntries(input, model);
  expect(entries[1]?.model?.[0]).toMatchObject({ content: text });
  expect(JSON.stringify(entries).match(/> Snapshot/g)).toHaveLength(1);
});

test('checkpoints record raw promptMode and stay isolated across managed/raw boundaries', () => {
  const managed = createPiContextCheckpoint('turn-1', [
    { role: 'user', content: 'Managed turn', timestamp: 0 },
  ])!;
  const raw = createPiContextCheckpoint(
    'turn-1',
    [{ role: 'user', content: 'Pure turn', timestamp: 0 }],
    { promptMode: 'raw' },
  )!;

  expect(isPiContextCheckpointCompatible(managed, 'managed')).toBe(true);
  expect(isPiContextCheckpointCompatible(managed, 'raw')).toBe(false);
  expect(isPiContextCheckpointCompatible(raw, 'raw')).toBe(true);
  expect(isPiContextCheckpointCompatible(raw, 'managed')).toBe(false);
  const legacy = request().contextCheckpoint!;
  const oldManaged = { ...managed, promptMode: undefined };
  const oldRaw = {
    ...oldManaged,
    payload: { kind: 'pi-durable-context-v1', promptMode: 'raw', messages: [] },
  };
  for (const saved of [legacy, oldManaged]) {
    expect(isPiContextCheckpointCompatible(saved, 'managed')).toBe(true);
    expect(isPiContextCheckpointCompatible(saved, 'raw')).toBe(false);
    expect(projectPiContextSummary(saved, 'raw')).toBeNull();
  }
  expect(isPiContextCheckpointCompatible(oldRaw, 'raw')).toBe(true);
  expect(isPiContextCheckpointCompatible(oldRaw, 'managed')).toBe(false);
  for (const mode of ['managed', 'raw'] as const) {
    expect(isPiContextCheckpointCompatible({ ...oldRaw, promptMode: 'managed' }, mode)).toBe(false);
    expect(isPiContextCheckpointCompatible({ ...legacy, payload: {} }, mode)).toBe(false);
  }
});

describe('compaction boundaries', () => {
  const summary: Message = {
    role: 'user',
    timestamp: 10,
    content: [{ type: 'text', text: 'Earlier discussion' }],
  };
  const kept = { role: 'user', timestamp: 5, content: 'Recent question' } satisfies Message;
  function capture(tail: Message[], userId?: string, partial?: AssistantMessage) {
    const entry = (kind: string, id: number, message: Message): EntryRecord => ({
      id: id as EntryRecord['id'],
      conversationId: 1 as EntryRecord['conversationId'],
      kind,
      model: [message],
    });
    const head = {
      ...entry(CompactionEntry.kind, 9, summary),
      head: 1 as EntryRecord['id'],
      data: { reason: 'manual' },
    };
    const entries = [
      head,
      ...(partial ? [entry(AssistantEntry.kind, 1, partial)] : []),
      entry(UserEntry.kind, partial ? 2 : 1, kept),
      ...tail.map((message, i) => entry(AssistantEntry.kind, i + 3, message)),
    ];
    return createPiContextCheckpointFromView(
      'last',
      {
        head,
        entries,
        contributions: entries.map((item) => item.model!),
        messages: entries.flatMap((item) => item.model!),
      },
      { retainedUserMessageId: async () => userId },
    );
  }

  test('projects only the verified summary and rebuilds recent input with the destination mode', async () => {
    const checkpoint = await capture([emptyAssistantMessage(model)], 'question');
    expect(checkpoint!.payload).toMatchObject({ messages: [summary, kept, expect.anything()] });
    const projected = projectPiContextSummary(checkpoint!, 'raw')!;
    expect(projected.replayFromUserMessageId).toBe('question');
    expect(isPiContextCheckpointCompatible(projected, 'raw')).toBe(true);
    expect(projected.payload).toEqual({
      kind: 'pi-durable-context-v1',
      messages: [summary],
    });
    expect(
      projectPiContextSummary({ ...checkpoint!, promptMode: 'raw' }, 'managed')?.payload,
    ).toEqual(projected.payload);
    expect(
      projectPiContextSummary(
        {
          ...checkpoint!,
          payload: { kind: 'pi-durable-context-v1', messages: [kept] },
        },
        'raw',
      ),
    ).toBeNull();
    expect(
      projectPiContextSummary(createPiContextCheckpoint('last', [summary, kept])!, 'raw'),
    ).toBeNull();
    expect(projectPiContextSummary((await capture([], undefined))!, 'raw')).toBeNull();
  });

  test('when a full snapshot exceeds the limit, retain the exact prefix and replay the tail once', async () => {
    const large: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'text', text: 'x'.repeat(MAX_PI_CONTEXT_CHECKPOINT_BYTES) }],
    };
    const checkpoint = await capture([large], 'question');
    expect(checkpoint).toMatchObject({
      replayFromUserMessageId: 'question',
      payload: { messages: [summary] },
    });
    expect(validateRuntimeContextCheckpointCandidate(checkpoint).issue).toBeNull();
    expect(
      validateRuntimeContextCheckpointCandidate({
        ...checkpoint,
        replayFromUserMessageId: 'different-question',
      }).issue,
    ).toBe('CONTEXT_CHECKPOINT_INVALID');
    const entries = createWorkingPiEntries({ ...request(), contextCheckpoint: checkpoint }, model);
    expect(entries.flatMap((item) => item.model ?? []).map((message) => message.role)).toEqual([
      'user',
      'user',
      'assistant',
    ]);
    expect(await capture([large])).toBeNull();
    const suffix: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'text', text: 'Uncompacted suffix' }],
    };
    const partial = await capture([large], 'question', suffix);
    expect(partial).toMatchObject({
      replayFromUserMessageId: 'question',
      payload: { messages: [summary, expect.objectContaining({ content: suffix.content })] },
    });
    expect(projectPiContextSummary(partial!, 'raw')).toBeNull();
  });
});

describe('fitWorkingPiEntries', () => {
  const pngBase64 = 'ZmFrZS1wbmctYnl0ZXM=';
  const rawEntry = (mimeType = 'image/png', data = pngBase64): EntryDraft => ({
    kind: ToolResultEntry.kind,
    model: [
      {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'mcp_chart',
        content: [
          { type: 'text', text: 'Chart' },
          { type: 'image', data, mimeType },
        ],
        isError: false,
        timestamp: 1,
      },
    ],
    data: { diagnostics: [] },
  });

  test('resizes historical ToolResultEntry images using model limits and appends info diagnostics', async () => {
    const prepare = jest.fn(async () => ({
      data: 'AQID',
      mimeType: 'image/jpeg',
      convertedFrom: 'image/png',
      resized: { from: { width: 1600, height: 1200 }, to: { width: 800, height: 600 } },
    }));
    const customModel: Model<Api> = {
      ...model,
      input: ['text', 'image'],
      inputLimits: { images: { resize: { maxWidth: 800, maxHeight: 600, maxBytes: 1024 } } },
    };
    const userEntry: EntryDraft = {
      kind: UserEntry.kind,
      model: [{ role: 'user', content: 'Look', timestamp: 0 }],
    };

    const fitted = await fitWorkingPiEntries(
      [userEntry, rawEntry()],
      customModel,
      { prepare },
      new AbortController().signal,
    );

    expect(prepare).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/png', {
      maxWidth: 800,
      maxHeight: 600,
      maxBytes: 1024,
    });
    expect(fitted[0]).toBe(userEntry);
    expect(fitted[1]).toEqual({
      kind: ToolResultEntry.kind,
      model: [
        {
          role: 'toolResult',
          toolCallId: 'c1',
          toolName: 'mcp_chart',
          content: [
            { type: 'text', text: 'Chart' },
            { type: 'image', data: 'AQID', mimeType: 'image/jpeg' },
            {
              type: 'text',
              text: '<harness>\n[info] Converted from image/png to image/jpeg. Resized from 1600x1200 to 800x600. Multiply coordinates by 2.00 to map them to the original.\n</harness>',
            },
          ],
          isError: false,
          timestamp: 1,
        },
      ],
      data: {
        diagnostics: [
          {
            severity: 'info',
            code: 'image',
            message:
              'Converted from image/png to image/jpeg. Resized from 1600x1200 to 800x600. Multiply coordinates by 2.00 to map them to the original.',
          },
        ],
      },
    });
  });

  test('omits unpreparable historical images and leaves unchanged entries intact', async () => {
    const omitted = await fitWorkingPiEntries([rawEntry('image/webp')], model, {
      prepare: async () => undefined,
    });
    expect(omitted[0]).toMatchObject({
      kind: ToolResultEntry.kind,
      model: [
        {
          role: 'toolResult',
          content: [
            { type: 'text', text: 'Chart' },
            {
              type: 'text',
              text: '<harness>\n[info] An image (image/webp) cannot be prepared for the model and was left out.\n</harness>',
            },
          ],
        },
      ],
      data: {
        diagnostics: [
          {
            severity: 'info',
            code: 'image',
            message: 'An image (image/webp) cannot be prepared for the model and was left out.',
          },
        ],
      },
    });

    const entry = rawEntry('image/png', pngBase64);
    const unchanged = await fitWorkingPiEntries([entry], model, {
      prepare: async () => ({ data: pngBase64, mimeType: 'image/png' }),
    });
    expect(unchanged[0]).toBe(entry);
  });
});
