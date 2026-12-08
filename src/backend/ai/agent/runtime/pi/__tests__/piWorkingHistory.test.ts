import type { Api, AssistantMessage, Model, ToolResultMessage } from '@earendil-works/pi-ai';
import {
  AssistantEntry,
  CompactionEntry,
  ResetEntry,
  ToolResultEntry,
  UserEntry,
  type EntryDraft,
} from '@earendil-works/pi-durable';

import { formatMessageQuote } from '../../../host/turnRuntimeInput';
import type { RuntimeExecutionRequest } from '../../types';
import { PI_CONTEXT_CHECKPOINT_KIND } from '../piLegacyCheckpoint';
import { emptyAssistantMessage } from '../piStreamEvents';
import {
  createPiContextCheckpoint,
  createWorkingPiEntries,
  fitWorkingPiEntries,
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
        { role: 'user', content: 'x'.repeat(256 * 1024), timestamp: 0 },
      ]),
    ).toBeNull();
    input.contextCheckpoint = null;
    input.history[0].messages[0].parts = [{ type: 'text', text: 'x'.repeat(300_000) }];
    expect(createWorkingPiEntries(input, model)[0]?.model?.[0]).toMatchObject({
      content: 'x'.repeat(300_000),
    });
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
