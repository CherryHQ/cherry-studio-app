import type { Api, AssistantMessage, JsonValue, Model } from '@earendil-works/pi-ai';
import {
  ToolResultEntry,
  type EntryRecord,
  type SubmissionRecord,
} from '@earendil-works/pi-durable';

import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';

import { buildAgentSystemPrompt } from '../../../host/agentSystemPrompt';
import { projectDurableHostTurn } from '../../../host/durableHostProjection';
import { toAgentErrorView, toAgentMessagePart } from '../../../host/runtimeProjection';
import { DURABLE_IMAGE_TOOL_NAME } from '../../durableTypes';
import { RuntimeJsonValueSchema } from '../../runtimeSchemas';
import type { RuntimeError } from '../../types';
import { PiCodemodeArtifactsEntry } from '../piCodemodeFiles';
import { PiCodemodeMcpResultEntry } from '../piCodemodeResults';
import {
  failedPiToolGroups,
  PiConfigurationSchema,
  piSubmissionMetadata,
  PiToolBlueprintSchema,
  projectPiTurn,
  readPiSubmission,
  replayablePiUserMessageId,
  serializePiConfiguration,
  withPiContinuationUsage,
} from '../piDurableProjection';
import { piDurableSetupError } from '../piDurableStream';
import { piModelTerminalErrorAttributes } from '../piModelDiagnostics';
import * as modelError from '../piModelError';
import * as webResponse from '../PiWebResponse';

const writeFile = {
  ref: { source: 'builtin' as const, capabilityId: 'write_file' },
  providerName: 'write_file',
  displayName: 'Write file',
  description: 'Write a file.',
  inputSchema: {},
  inputPreview: { textField: 'content', nameField: 'filename' },
  approval: 'auto' as const,
};

test('older configurations remain readable and current replaceable instructions round-trip', () => {
  const old = {
    version: 1,
    model: { providerId: 'p', modelId: 'm' },
    instructions: 'App policy',
    options: {},
    tools: [],
  };
  expect(PiConfigurationSchema.parse(old).initialInstructions).toEqual([]);
  const current = {
    ...old,
    initialInstructions: [{ key: 'skill:notes', text: 'Current skill body' }],
  };
  expect(
    PiConfigurationSchema.parse(JSON.parse(JSON.stringify(current))).initialInstructions,
  ).toEqual(current.initialInstructions);
});

test('preserves raw promptMode in stored durable configuration', () => {
  const raw = PiConfigurationSchema.parse({
    version: 2,
    promptMode: 'raw',
    model: { providerId: 'p', modelId: 'm' },
    instructions: '',
    options: {},
    tools: [],
  });
  expect(raw.promptMode).toBe('raw');
  expect(PiConfigurationSchema.parse(JSON.parse(JSON.stringify(raw)))).toEqual(raw);
});

test.each(['standard', 'minimal'] as const)(
  'migrates only the automatic date in released %s prompts and preserves user instructions',
  (mode) => {
    const date = '\n\n## Current Date\n\nThe current local date is `2026-12-31`.';
    const language = '\n\n## Response Language\n';
    const instructions = buildAgentSystemPrompt({
      mode,
      agentInstructions: `Keep this quoted example:${date}${language}Example language.`,
      appLanguage: 'en-US',
      tools: [],
    });
    const old = {
      version: 1,
      model: { providerId: 'p', modelId: 'm' },
      instructions: instructions.replace(language, `${date}${language}`),
      options: {},
      tools: [],
    };
    const migrated = PiConfigurationSchema.parse(old);
    expect(migrated).toMatchObject({ version: 2, instructions });
    expect(PiConfigurationSchema.parse(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
    expect(PiConfigurationSchema.parse({ ...old, version: 2 }).instructions).toBe(old.instructions);
  },
);

const metadata = {
  kind: 'cherry.input',
  version: 1,
  requestId: 'request',
  turnId: 'turn',
  userMessageId: 'user',
  assistantMessageId: 'assistant',
  createdAt: 1_000,
  metadata: {},
  tools: [writeFile],
};
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function call(content: string, timestamp: number, durationMs?: number): AssistantMessage {
  return {
    role: 'assistant',
    api: 'cherry',
    provider: 'provider',
    model: 'model',
    content: [
      {
        type: 'toolCall',
        id: 'call',
        name: 'write_file',
        arguments: { filename: 'notes.md', content },
      },
    ],
    stopReason: 'toolUse',
    timestamp,
    ...(durationMs !== undefined ? { durationMs } : {}),
    usage,
  };
}

test('submission storage validates tool schemas and strips live handlers while retaining policy', () => {
  const request = {
    requestId: 'request',
    turnId: 'turn',
    userMessageId: 'question',
    assistantMessageId: 'reply',
    createdAt: 1,
    input: [],
    metadata: {},
  };
  const tool = {
    ...writeFile,
    approval: 'ask' as const,
    deferred: true,
    autoApprovalEligible: false,
    executionContext: { location: 'remote', scope: 'server' } as const,
    execute: async () => ({ value: null, artifacts: [] }),
    transient: 'session only',
  };
  const result = piSubmissionMetadata(request, [tool]);
  expect(result.tools).toEqual([
    { ...writeFile, approval: 'ask', deferred: true, autoApprovalEligible: false },
  ]);
  expect(() =>
    piSubmissionMetadata(request, [{ ...tool, inputSchema: { nested: [NaN] } }]),
  ).toThrow();
});

test('only standalone user submissions establish a replay boundary', () => {
  expect(replayablePiUserMessageId(metadata)).toBe('user');
  expect(replayablePiUserMessageId(undefined)).toBeUndefined();
  expect(replayablePiUserMessageId({ ...metadata, version: 0 })).toBeUndefined();
  expect(replayablePiUserMessageId({ ...metadata, hasRetainedOutput: true })).toBeUndefined();
  expect(replayablePiUserMessageId({ ...metadata, metadata: { steer: true } })).toBeUndefined();
  expect(
    replayablePiUserMessageId({
      ...metadata,
      metadata: { retainedParts: [{ type: 'text', text: 'Partial answer' }] },
    }),
  ).toBeUndefined();
});

test('stored tool blueprints keep deferred discovery across restarts', () => {
  expect(PiToolBlueprintSchema.parse({ ...writeFile, deferred: true })).toMatchObject({
    deferred: true,
  });
  expect(PiToolBlueprintSchema.parse(writeFile)).not.toHaveProperty('deferred');
});

test('stored tool blueprints keep declared effects across serialization while leaving legacy snapshots readable', () => {
  expect(PiToolBlueprintSchema.parse({ ...writeFile, effect: 'read' })).toMatchObject({
    effect: 'read',
  });
  expect(PiToolBlueprintSchema.parse({ ...writeFile, effect: 'write' })).toMatchObject({
    effect: 'write',
  });
  expect(PiToolBlueprintSchema.parse(writeFile)).not.toHaveProperty('effect');

  const roundTripped = PiConfigurationSchema.parse(
    JSON.parse(
      JSON.stringify({
        version: 2,
        model: { providerId: 'p', modelId: 'm' },
        instructions: 'App policy',
        options: {},
        tools: [
          { ...writeFile, effect: 'read' },
          { ...writeFile, providerName: 'write_only', effect: 'write' },
          { ...writeFile, providerName: 'legacy_unknown' },
        ],
      }),
    ),
  );
  expect(roundTripped.tools.map((tool) => tool.effect)).toEqual(['read', 'write', undefined]);
  expect(roundTripped.tools[2]).not.toHaveProperty('effect');
});

describe('Pi turn projection', () => {
  function projectTerminal(
    message: AssistantMessage,
    overrides: Partial<Parameters<typeof projectPiTurn>[0]> = {},
  ) {
    return projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 2 } as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [message] },
      ] as unknown as EntryRecord[],
      ...overrides,
    });
  }

  test('recovers a committed tool call from a legacy #2517 autoModelPlan during live observation', () => {
    const stored = readPiSubmission({
      ...metadata,
      metadata: {
        autoModelPlan: {
          version: 'plan/p1/1',
          stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
          attempts: [
            { modelId: 'a', displayName: 'A' },
            { modelId: 'b', displayName: 'B' },
          ],
        },
        autoModelIdentityKey: 'account:u1',
      },
    });
    const message = { ...call('notes', 2_000), model: 'b' };
    const active = { active: true, stored };
    expect(projectTerminal(message, active).resolvedAutoModel).toMatchObject({
      modelId: 'b',
      name: 'B',
    });
  });

  test('recovers a committed tool call from the nested Auto execution decision during live observation', () => {
    const stored = readPiSubmission({
      ...metadata,
      metadata: {
        autoDecision: {
          version: 'plan/p1/1',
          stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
          modelNames: { a: 'A', b: 'B' },
        },
      },
    });
    const message = { ...call('notes', 2_000), model: 'b' };
    const active = { active: true, stored };
    expect(projectTerminal(message, active).resolvedAutoModel).toMatchObject({
      modelId: 'b',
      name: 'B',
    });
    expect(projectTerminal({ ...message, content: [] }, active).resolvedAutoModel).toBeUndefined();
  });

  test.each<{ content: AssistantMessage['content'] }>([
    { content: [] },
    { content: [{ type: 'text', text: ' \n\t' }] },
    { content: [{ type: 'thinking', thinking: ' \n\t', thinkingSignature: 'opaque-replay' }] },
  ])('rejects an empty completed reply: %j', ({ content }) => {
    const message: AssistantMessage = { ...call('', 2_000), content, stopReason: 'stop' };
    for (const continued of [false, true]) {
      const turn = projectTerminal(message, { continued });
      expect(turn).toMatchObject({ status: 'failed', hasAssistant: true });
      expect(toAgentErrorView(turn.error!)).toMatchObject({
        code: 'EXECUTION_FAILED',
        retryable: true,
        failure: { reasonCode: 'parse', source: { code: 'invalid_response' } },
      });
      expect(message.stopReason).toBe('stop');
    }
  });

  test('reports output_length_limit instead of parse error when reasoning exhausts max output tokens', () => {
    const message: AssistantMessage = {
      ...call('', 2_000),
      content: [{ type: 'thinking', thinking: '', thinkingSignature: 'encrypted-reasoning' }],
      stopReason: 'length',
      rawStopReason: 'incomplete.max_output_tokens',
    };
    const turn = projectTerminal(message);
    expect(turn).toMatchObject({ status: 'failed', hasAssistant: true });
    expect(toAgentErrorView(turn.error!)).toMatchObject({
      code: 'EXECUTION_FAILED',
      retryable: true,
      failure: {
        reasonCode: 'unknown',
        source: { layer: 'provider', code: 'output_length_limit' },
        context: {
          providerId: 'provider',
          modelId: 'model',
          finishReason: 'incomplete.max_output_tokens',
        },
      },
    });
  });

  test('fails with output_length_limit instead of completing blank when final step after tool calls hits length', () => {
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 4 } as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('hello', 2_000)] },
        {
          id: 3,
          conversationId: 1,
          kind: ToolResultEntry.kind,
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: 'call',
              toolName: 'write_file',
              content: [{ type: 'text', text: 'saved' }],
              isError: false,
              timestamp: 2_100,
            },
          ],
        },
        {
          id: 4,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...call('', 2_200),
              content: [{ type: 'thinking', thinking: 'Summarizing results' }],
              stopReason: 'length',
              rawStopReason: 'max_tokens',
            },
          ],
        },
      ] as unknown as EntryRecord[],
    });
    expect(turn).toMatchObject({
      status: 'failed',
      hasAssistant: true,
      error: {
        code: 'output_length_limit',
        retryable: true,
        origin: 'provider',
        context: { providerId: 'provider', modelId: 'model', finishReason: 'max_tokens' },
      },
    });
    expect(turn.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool', state: 'output-available' }),
        expect.objectContaining({ type: 'reasoning', text: 'Summarizing results' }),
      ]),
    );
  });

  test('keeps a truncated reply completed when the final assistant message contains visible text', () => {
    const turn = projectTerminal({
      ...call('', 2_000),
      content: [
        { type: 'thinking', thinking: 'Planned answer' },
        { type: 'text', text: 'Partial answer before hitting the token limit' },
      ],
      stopReason: 'length',
      rawStopReason: 'incomplete.max_output_tokens',
    });
    expect(turn).toMatchObject({ status: 'completed', error: null });

    const withInvisibleTrailingThinking = projectTerminal({
      ...call('', 2_000),
      content: [
        { type: 'text', text: 'Partial answer before empty signature' },
        { type: 'thinking', thinking: '', thinkingSignature: 'encrypted-tail' },
      ],
      stopReason: 'length',
    });
    expect(withInvisibleTrailingThinking).toMatchObject({ status: 'completed', error: null });
  });

  test('fails with output_length_limit when length truncation leaves only empty content or pre-process text', () => {
    const emptyLength = projectTerminal({
      ...call('', 2_000),
      content: [],
      stopReason: 'length',
      rawStopReason: 'max_tokens',
    });
    expect(emptyLength).toMatchObject({
      status: 'failed',
      error: {
        code: 'output_length_limit',
        origin: 'provider',
        context: { finishReason: 'max_tokens' },
      },
    });

    const textBeforeTruncatedTool = projectTerminal({
      ...call('', 2_000),
      content: [
        { type: 'text', text: 'Let me search for that first.' },
        { type: 'toolCall', id: 'call-1', name: 'write_file', arguments: {} },
      ],
      stopReason: 'length',
    });
    expect(textBeforeTruncatedTool).toMatchObject({
      status: 'failed',
      error: { code: 'output_length_limit', retryable: true },
    });
    expect(textBeforeTruncatedTool.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'text', text: 'Let me search for that first.' }),
        expect.objectContaining({ type: 'tool', state: 'interrupted' }),
      ]),
    );
    const hostProjected = projectDurableHostTurn({
      ...textBeforeTruncatedTool,
      metadata: {
        userParts: [],
        referencedFileEntryIds: [],
        hasHistoryBeforeActiveTurn: false,
        inferenceSnapshot: {
          version: 1,
          model: {
            uniqueModelId: 'provider::model',
            providerId: 'provider',
            modelId: 'model',
            name: 'Model',
          },
          tools: [],
          parameters: {},
        },
      },
    });
    expect(hostProjected.assistant?.status).toBe('error');
    expect(hostProjected.assistant?.parts.at(-1)).toMatchObject({
      type: 'data-error',
      data: {
        code: 'EXECUTION_FAILED',
        retryable: true,
        failure: {
          source: { layer: 'provider', code: 'output_length_limit' },
        },
      },
    });

    const textBeforeVisibleThinking = projectTerminal({
      ...call('', 2_000),
      content: [
        { type: 'text', text: 'Initial note' },
        { type: 'thinking', thinking: 'Reconsidering the response...' },
      ],
      stopReason: 'length',
    });
    expect(textBeforeVisibleThinking).toMatchObject({
      status: 'failed',
      error: { code: 'output_length_limit', retryable: true },
    });
  });

  test('checks only the final continuation segment after pause_turn for trailing answer text', () => {
    const base = call('', 2_000);
    const emptyContinuation = withPiContinuationUsage(
      {
        ...base,
        api: 'anthropic-messages',
        content: [{ type: 'text', text: 'Searching. ' }],
        stopReason: 'length',
        rawStopReason: 'max_tokens',
      },
      base.usage,
      1,
    );
    const failedTurn = projectTerminal(emptyContinuation);
    expect(failedTurn).toMatchObject({
      status: 'failed',
      error: { code: 'output_length_limit', retryable: true },
    });
    expect(failedTurn.parts).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'text', text: 'Searching. ' })]),
    );

    const populatedContinuation = withPiContinuationUsage(
      {
        ...base,
        api: 'anthropic-messages',
        content: [
          { type: 'text', text: 'Searching. ' },
          { type: 'text', text: 'Here is the partial summary.' },
        ],
        stopReason: 'length',
        rawStopReason: 'max_tokens',
      },
      base.usage,
      1,
    );
    expect(projectTerminal(populatedContinuation)).toMatchObject({
      status: 'completed',
      error: null,
    });
  });

  test('keeps Code Mode artifact receipt IDs and order stable across nested results and settled tool output', () => {
    const firstArtifact = {
      ref: { kind: 'managed-file' as const, fileEntryId: 'file-1' },
      name: 'draft.csv',
      mediaType: 'text/csv',
      kind: 'created' as const,
    };
    const updatedFirstArtifact = {
      ...firstArtifact,
      name: 'report.csv',
    };
    const secondArtifact = {
      ref: { kind: 'managed-file' as const, fileEntryId: 'file-2' },
      name: 'chart.png',
      mediaType: 'image/png',
      kind: 'created' as const,
    };
    const callMessage: AssistantMessage = {
      ...call('', 2_000),
      content: [
        {
          type: 'toolCall',
          id: 'call-codemode',
          name: 'codemode',
          arguments: { code: 'return 1;' },
        },
      ],
    };
    const toolCallEntry = {
      id: 2,
      conversationId: 1,
      kind: 'pi.assistant',
      model: [callMessage],
    } as unknown as EntryRecord;
    const receiptEntry = {
      id: 3,
      conversationId: 1,
      kind: PiCodemodeArtifactsEntry.kind,
      data: {
        callId: 'call-codemode',
        artifacts: [firstArtifact],
      },
    } as unknown as EntryRecord;
    const mcpEntry = {
      id: 4,
      conversationId: 1,
      kind: PiCodemodeMcpResultEntry.kind,
      data: {
        parentCallId: 'call-codemode',
        callId: 'call-mcp-1',
        ref: { source: 'mcp', serverId: 'srv', rawToolName: 'lookup' },
        providerName: 'mcp_lookup',
        displayName: 'lookup',
        input: { query: 'sales' },
        output: { value: { ok: true }, artifacts: [] },
      },
    } as unknown as EntryRecord;
    const toolResultEntry = {
      id: 5,
      conversationId: 1,
      kind: ToolResultEntry.kind,
      data: { diagnostics: [] },
      model: [
        {
          role: 'toolResult',
          toolCallId: 'call-codemode',
          toolName: 'codemode',
          content: [{ type: 'text', text: 'done' }],
          details: {
            kind: 'cherry.tool-result',
            ref: { source: 'builtin', capabilityId: 'run_js' },
            providerName: 'codemode',
            displayName: 'Run JS',
            output: {
              value: { output: 'done' },
              artifacts: [updatedFirstArtifact, secondArtifact],
            },
          },
          isError: false,
          timestamp: 2_500,
        },
      ],
    } as unknown as EntryRecord;
    const finalAssistantEntry = {
      id: 6,
      conversationId: 1,
      kind: 'pi.assistant',
      model: [
        {
          ...call('', 3_000),
          content: [{ type: 'text', text: 'Finished generating files.' }],
          stopReason: 'stop',
        },
      ],
    } as unknown as EntryRecord;

    const project = (entries: EntryRecord[], active: boolean, partial?: AssistantMessage) =>
      projectPiTurn({
        lane: { sessionId: 'session', slot: 0 },
        metadata,
        active,
        partial,
        record: {
          id: 1,
          type: 'input',
          status: active ? 'placed' : 'done',
          entry: 1,
          ...(active ? {} : { answer: 6 }),
        } as SubmissionRecord,
        entries,
      });

    const whileRunning = project([toolCallEntry, receiptEntry], true);
    expect(whileRunning.parts.map((part) => [part.id, part.type])).toEqual([
      ['pi:2:block:0', 'tool'],
      ['pi:3:artifact:file-1', 'file'],
    ]);

    const afterMcp = project([toolCallEntry, receiptEntry, mcpEntry], true);
    expect(afterMcp.parts.map((part) => [part.id, part.type])).toEqual([
      ['pi:2:block:0', 'tool'],
      ['pi:3:artifact:file-1', 'file'],
      ['pi:4:mcp-result', 'tool'],
    ]);

    const afterToolResult = project(
      [toolCallEntry, receiptEntry, mcpEntry, toolResultEntry],
      true,
      {
        ...call('', 2_800),
        content: [{ type: 'text', text: 'Finished' }],
        stopReason: 'stop',
      },
    );
    expect(afterToolResult.parts.map((part) => [part.id, part.type])).toEqual([
      ['pi:2:block:0', 'tool'],
      ['pi:3:artifact:file-1', 'file'],
      ['pi:4:mcp-result', 'tool'],
      ['pi:5:artifact:file-2', 'file'],
      ['pi:live:1:block:0', 'text'],
    ]);
    expect(afterToolResult.parts[1]).toMatchObject({
      id: 'pi:3:artifact:file-1',
      type: 'file',
      name: 'report.csv',
      mediaType: 'text/csv',
    });

    const completed = project(
      [toolCallEntry, receiptEntry, mcpEntry, toolResultEntry, finalAssistantEntry],
      false,
    );
    expect(completed.parts.map((part) => [part.id, part.type])).toEqual([
      ['pi:2:block:0', 'tool'],
      ['pi:3:artifact:file-1', 'file'],
      ['pi:4:mcp-result', 'tool'],
      ['pi:5:artifact:file-2', 'file'],
      ['pi:6:block:0', 'text'],
    ]);
  });

  test('deduplicates repeated receipts, tool-result-first receipts, and cross-call file artifacts', () => {
    const artifact = {
      ref: { kind: 'managed-file' as const, fileEntryId: 'file-shared' },
      name: 'v1.txt',
      mediaType: 'text/plain',
      kind: 'created' as const,
    };
    const callMessage: AssistantMessage = {
      ...call('', 2_000),
      content: [
        { type: 'toolCall', id: 'call-1', name: 'codemode', arguments: { code: '1' } },
        { type: 'toolCall', id: 'call-2', name: 'write_file', arguments: { filename: 'v1.txt' } },
      ],
    };
    const entries: EntryRecord[] = [
      { id: 2, conversationId: 1, kind: 'pi.assistant', model: [callMessage] },
      {
        id: 3,
        conversationId: 1,
        kind: ToolResultEntry.kind,
        data: { diagnostics: [] },
        model: [
          {
            role: 'toolResult',
            toolCallId: 'call-1',
            toolName: 'codemode',
            content: [{ type: 'text', text: 'ok' }],
            details: {
              kind: 'cherry.tool-result',
              ref: { source: 'builtin', capabilityId: 'run_js' },
              providerName: 'codemode',
              displayName: 'Run JS',
              output: { value: { output: 'ok' }, artifacts: [artifact] },
            },
            isError: false,
            timestamp: 2_100,
          },
        ],
      },
      {
        id: 4,
        conversationId: 1,
        kind: PiCodemodeArtifactsEntry.kind,
        data: {
          callId: 'call-1',
          artifacts: [
            { ...artifact, name: 'v2.txt' },
            { ...artifact, name: 'v3.txt' },
          ],
        },
      },
      {
        id: 5,
        conversationId: 1,
        kind: ToolResultEntry.kind,
        data: { diagnostics: [] },
        model: [
          {
            role: 'toolResult',
            toolCallId: 'call-2',
            toolName: 'write_file',
            content: [{ type: 'text', text: 'written' }],
            details: {
              kind: 'cherry.tool-result',
              ref: { source: 'builtin', capabilityId: 'write_file' },
              providerName: 'write_file',
              displayName: 'Write file',
              output: {
                value: { ok: true },
                artifacts: [{ ...artifact, name: 'final.txt', mediaType: 'text/markdown' }],
              },
            },
            isError: false,
            timestamp: 2_200,
          },
        ],
      },
    ] as unknown as EntryRecord[];

    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      active: true,
      record: { id: 1, type: 'input', status: 'placed', entry: 1 } as SubmissionRecord,
      entries,
    });

    const fileParts = turn.parts.filter((part) => part.type === 'file');
    expect(fileParts).toEqual([
      {
        id: 'pi:3:artifact:file-shared',
        type: 'file',
        ref: artifact.ref,
        name: 'final.txt',
        mediaType: 'text/markdown',
        purpose: 'artifact',
      },
    ]);
  });

  test.each(['', '   ', null, undefined, 123])(
    'normalizes an empty or non-string provider tool call name %j so host projection stays valid',
    (invalidName) => {
      const hostMetadata = piSubmissionMetadata(
        {
          requestId: 'request-empty-tool',
          turnId: 'turn-empty-tool',
          userMessageId: 'user-1',
          assistantMessageId: 'assistant-1',
          createdAt: 1_000,
          input: [{ type: 'text', text: 'Question' }],
          metadata: {
            userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
            inferenceSnapshot: {
              version: 1,
              model: {
                uniqueModelId: 'provider::model',
                providerId: 'provider',
                modelId: 'model',
                name: 'Model',
              },
              parameters: {},
              tools: [],
            },
            referencedFileEntryIds: [],
            hasHistoryBeforeActiveTurn: false,
          },
        },
        [],
      );
      const turn = projectTerminal(
        {
          ...call('', 2_000),
          content: [
            {
              type: 'toolCall',
              id: 'call-empty',
              name: invalidName as unknown as string,
              arguments: null as never,
            },
          ],
          stopReason: 'toolUse',
        },
        { metadata: hostMetadata },
      );
      expect(turn.parts).toEqual([
        expect.objectContaining({
          type: 'tool',
          toolRef: { source: 'meta', name: 'unknown_tool' },
          providerName: 'unknown_tool',
          displayName: 'unknown_tool',
        }),
      ]);
      const projected = projectDurableHostTurn(turn);
      expect(projected.assistant?.parts[0]).toMatchObject({
        type: 'dynamic-tool',
        toolRef: { source: 'meta', name: 'unknown_tool' },
        toolName: 'unknown_tool',
      });
    },
  );

  test('correlates numeric toolCallId between call and result instead of marking the tool interrupted', () => {
    const hostMetadata = piSubmissionMetadata(
      {
        requestId: 'request-numeric-id',
        turnId: 'turn-numeric-id',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        createdAt: 1_000,
        input: [{ type: 'text', text: 'Question' }],
        metadata: {
          userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
          inferenceSnapshot: {
            version: 1,
            model: {
              uniqueModelId: 'provider::model',
              providerId: 'provider',
              modelId: 'model',
              name: 'Model',
            },
            parameters: {},
            tools: [],
          },
          referencedFileEntryIds: [],
          hasHistoryBeforeActiveTurn: false,
        },
      },
      [{ ...writeFile, execute: async () => ({ value: { ok: true }, artifacts: [] }) }],
    );
    const numericId = 123 as unknown as string;
    const turn = projectPiTurn({
      lane: { sessionId: 'session-1', slot: 0 },
      metadata: hostMetadata,
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 4 } as SubmissionRecord,
      entries: [
        {
          id: 2,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...call('', 2_000),
              content: [{ type: 'toolCall', id: numericId, name: 'write_file', arguments: {} }],
              stopReason: 'toolUse',
            },
          ],
        },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: numericId,
              toolName: 'write_file',
              content: [{ type: 'text', text: 'file written' }],
              isError: false,
              timestamp: 2_500,
              durationMs: 500,
            },
          ],
        },
        {
          id: 4,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [call('Done', 3_000)],
        },
      ] as unknown as EntryRecord[],
    });
    expect(turn.parts[0]).toMatchObject({
      type: 'tool',
      toolCallId: '123',
      state: 'output-available',
    });
    expect(turn.timing?.tools).toEqual([
      expect.objectContaining({ toolCallId: '123', toolName: 'write_file' }),
    ]);
    const projected = projectDurableHostTurn(turn);
    expect(projected.assistant?.parts[0]).toMatchObject({
      type: 'dynamic-tool',
      toolCallId: '123',
      state: 'output-available',
    });
  });

  test('omits optional tool timing when provider returns an empty toolCallId so host projection succeeds', () => {
    const hostMetadata = piSubmissionMetadata(
      {
        requestId: 'request-empty-id',
        turnId: 'turn-empty-id',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        createdAt: 1_000,
        input: [{ type: 'text', text: 'Question' }],
        metadata: {
          userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
          inferenceSnapshot: {
            version: 1,
            model: {
              uniqueModelId: 'provider::model',
              providerId: 'provider',
              modelId: 'model',
              name: 'Model',
            },
            parameters: {},
            tools: [],
          },
          referencedFileEntryIds: [],
          hasHistoryBeforeActiveTurn: false,
        },
      },
      [{ ...writeFile, execute: async () => ({ value: { ok: true }, artifacts: [] }) }],
    );
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata: hostMetadata,
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 3 } as SubmissionRecord,
      entries: [
        {
          id: 2,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...call('', 2_000),
              content: [{ type: 'toolCall', id: '', name: 'write_file', arguments: {} }],
              stopReason: 'toolUse',
            },
          ],
        },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: '',
              toolName: 'write_file',
              content: [{ type: 'text', text: 'saved' }],
              isError: false,
              timestamp: 2_100,
              durationMs: 100,
            },
          ],
        },
      ] as unknown as EntryRecord[],
    });
    const projected = projectDurableHostTurn(turn);
    expect(projected.assistant?.parts[0]).toMatchObject({
      type: 'dynamic-tool',
      toolCallId: '',
      state: 'output-available',
    });
    expect(projected.assistant?.stats?.runtimeTiming?.spans).toEqual([]);
  });

  test('keeps coalesced input placeholders without an answer entry completed', () => {
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      continued: true,
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 4 } as SubmissionRecord,
      entries: [{ id: 1, conversationId: 1, kind: 'pi.user' }] as unknown as EntryRecord[],
    });
    expect(turn).toMatchObject({ status: 'completed', hasAssistant: true, parts: [], error: null });
  });

  test('keeps a resumed retry completed when the host retained prior output', () => {
    const retained = piSubmissionMetadata(
      {
        requestId: 'request-1',
        turnId: 'turn-1',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        createdAt: 1_000,
        input: [{ type: 'text', text: 'Question' }],
        hasRetainedOutput: true,
        metadata: {
          userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
          inferenceSnapshot: {
            version: 1,
            model: {
              uniqueModelId: 'provider::model',
              providerId: 'provider',
              modelId: 'model',
              name: 'Model',
            },
            parameters: {},
            tools: [],
          },
          referencedFileEntryIds: [],
        },
      },
      [],
    );
    const turn = projectTerminal(
      { ...call('', 2_000), content: [], stopReason: 'stop' },
      { metadata: retained },
    );
    expect(turn).toMatchObject({ status: 'completed', parts: [], error: null });
  });

  test('keeps a legacy resumed retry completed when metadata.retainedParts is present', () => {
    const legacy = piSubmissionMetadata(
      {
        requestId: 'request-1',
        turnId: 'turn-1',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        createdAt: 1_000,
        input: [{ type: 'text', text: 'Question' }],
        metadata: {
          retainedParts: [
            {
              id: 'tool-1',
              type: 'dynamic-tool',
              toolCallId: 'call-1',
              toolRef: { source: 'builtin', capabilityId: 'load_workflow' },
              toolName: 'load_workflow',
              title: 'Load workflow',
              state: 'output-available',
              input: { workflow_id: 'plugin:feishu-1' },
              output: { value: { status: 'ok' }, artifacts: [] },
            },
          ],
          userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
          inferenceSnapshot: {
            version: 1,
            model: {
              uniqueModelId: 'provider::model',
              providerId: 'provider',
              modelId: 'model',
              name: 'Model',
            },
            parameters: {},
            tools: [],
          },
          referencedFileEntryIds: [],
        },
      },
      [],
    );
    const turn = projectTerminal(
      { ...call('', 2_000), content: [], stopReason: 'stop' },
      { metadata: legacy },
    );
    expect(turn).toMatchObject({ status: 'completed', parts: [], error: null });
  });

  test('still fails legacy submissions when metadata.retainedParts only contains errors or blank text', () => {
    const errorOnly = piSubmissionMetadata(
      {
        requestId: 'request-1',
        turnId: 'turn-1',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        createdAt: 1_000,
        input: [{ type: 'text', text: 'Question' }],
        metadata: {
          retainedParts: [
            { id: 'err-1', type: 'data-error', errorText: 'Previous error' },
            { id: 'blank-1', type: 'text', text: '   ', state: 'done' },
          ],
          userParts: [{ id: 'part-1', type: 'text', text: 'Question', state: 'done' }],
          inferenceSnapshot: {
            version: 1,
            model: {
              uniqueModelId: 'provider::model',
              providerId: 'provider',
              modelId: 'model',
              name: 'Model',
            },
            parameters: {},
            tools: [],
          },
          referencedFileEntryIds: [],
        },
      },
      [],
    );
    const turn = projectTerminal(
      { ...call('', 2_000), content: [], stopReason: 'stop' },
      { metadata: errorOnly },
    );
    expect(turn).toMatchObject({
      status: 'failed',
      parts: [],
      error: { code: 'invalid_response', retryable: true },
    });
  });

  test.each<{ content: AssistantMessage['content'] }>([
    { content: [{ type: 'text', text: 'Answer' }] },
    { content: [{ type: 'thinking', thinking: 'Reasoning' }] },
    { content: call('', 2_000).content },
  ])('keeps meaningful terminal content: %j', ({ content }) => {
    const turn = projectTerminal({ ...call('', 2_000), content, stopReason: 'stop' });
    expect(turn).toMatchObject({ status: 'completed', error: null });
  });

  test.each(['source', 'suggestions'])('keeps a reply containing only web %s', (kind) => {
    const turn = projectTerminal({
      ...call('', 2_000),
      content: [],
      stopReason: 'stop',
      diagnostics: [
        {
          type: 'cherry.web',
          timestamp: 2_000,
          details: {
            version: 1,
            sources: kind === 'source' ? [{ sourceId: 'source', url: 'https://example.com' }] : [],
            ...(kind === 'suggestions' ? { suggestions: '<p>Search suggestions</p>' } : {}),
            texts: [],
            failed: false,
          },
        },
      ],
    });
    expect(turn).toMatchObject({ status: 'completed', error: null });
    expect(turn.parts).toHaveLength(1);
  });

  test.each(['image/png', 'text/plain'])(
    'keeps a tool result and its %s artifact when the final model response is empty',
    (mediaType) => {
      const message: AssistantMessage = { ...call('', 2_000), content: [], stopReason: 'stop' };
      const turn = projectTerminal(message, {
        record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 4 } as SubmissionRecord,
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('body', 2_000)] },
          {
            id: 3,
            conversationId: 1,
            kind: 'pi.tool-result',
            data: { diagnostics: [] },
            model: [
              {
                role: 'toolResult',
                toolCallId: 'call',
                toolName: 'write_file',
                content: [],
                isError: false,
                timestamp: 3_000,
                details: {
                  kind: 'cherry.tool-result',
                  ref: writeFile.ref,
                  providerName: writeFile.providerName,
                  displayName: writeFile.displayName,
                  output: {
                    value: 'saved',
                    artifacts: [
                      {
                        ref: { kind: 'managed-file', fileEntryId: 'file' },
                        mediaType,
                        name: 'output',
                        kind: 'created',
                      },
                    ],
                  },
                },
              },
            ],
          },
          { id: 4, conversationId: 1, kind: 'pi.assistant', model: [message] },
        ] as unknown as EntryRecord[],
      });
      expect(turn).toMatchObject({ status: 'completed', error: null });
      expect(turn.parts).toEqual([
        expect.objectContaining({ type: 'tool', state: 'output-available' }),
        expect.objectContaining({ type: 'file', mediaType }),
      ]);
    },
  );

  test.each(['aborted', 'interrupted'])('preserves an empty %s stop', (reason) => {
    const turn = projectTerminal(
      { ...call('', 2_000), content: [], stopReason: 'aborted' },
      {
        record: {
          id: 1,
          type: 'input',
          status: 'unanswered',
          entry: 1,
          reason,
        } as SubmissionRecord,
      },
    );
    expect(turn.status).toBe(reason === 'aborted' ? 'cancelled' : 'interrupted');
    expect(turn.error?.code).not.toBe('invalid_response');
  });

  test('keeps empty live replies running until they settle', () => {
    expect(projectTerminal({ ...call('', 2_000), content: [] }, { active: true }).status).toBe(
      'running',
    );
  });

  test('retains a terminal 429 even when Pi has an answer boundary', () => {
    const turn = projectTerminal({
      ...call('', 2_000),
      content: [],
      stopReason: 'error',
      errorMessage: 'Too many requests',
      diagnostics: [
        {
          type: 'provider_response_failure',
          timestamp: 2_000,
          error: { code: 'rate_limit_exceeded', message: 'Too many requests' },
          details: { status: 429 },
        },
      ],
    });
    expect(turn.status).toBe('failed');
    expect(toAgentErrorView(turn.error!)).toMatchObject({
      failure: { reasonCode: 'rate_limit', context: { statusCode: 429 } },
    });
  });

  test('a successful retry clears the earlier model failure', () => {
    const recovered: AssistantMessage = {
      ...call('', 3_000),
      content: [{ type: 'text', text: 'Recovered answer' }],
      stopReason: 'stop',
    };
    const turn = projectTerminal(recovered, {
      record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 3 } as SubmissionRecord,
      entries: [
        {
          id: 2,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...recovered,
              content: [],
              stopReason: 'error',
              errorMessage: 'Too many requests',
            },
          ],
        },
        { id: 3, conversationId: 1, kind: 'pi.assistant', model: [recovered] },
      ] as unknown as EntryRecord[],
    });
    expect(turn).toMatchObject({ status: 'completed', error: null });
  });

  test.each([
    { raw: undefined, code: 'stream_disconnected', category: 'network' },
    { raw: undefined, code: 'no_response', category: 'network' },
    { raw: 'SAFETY', category: 'content_filter' },
    { raw: 'MALFORMED_FUNCTION_CALL', category: 'unknown' },
    { raw: 'UNEXPECTED_TOOL_CALL', category: 'unknown' },
    { raw: 'TOO_MANY_TOOL_CALLS', category: 'unknown' },
    { raw: 'OTHER', category: 'unknown' },
    { raw: undefined, category: 'unknown' },
    { raw: 'private_finish_reason', category: 'unknown' },
  ])('projects provider reason $raw and code $code as $category', ({ raw, code, category }) => {
    const terminal: AssistantMessage = {
      ...call('', 2000),
      api: 'google-generative-ai',
      content: [],
      stopReason: 'error',
      rawStopReason: raw,
      errorMessage: 'Provider stopped.',
      diagnostics: code
        ? [
            {
              type: 'provider_response_failure',
              timestamp: 1,
              error: { code, message: 'Request failed.' },
            },
          ]
        : undefined,
    };
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: {
        id: 1,
        type: 'input',
        status: 'unanswered',
        reason: 'model_error',
        entry: 1,
      } as unknown as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
      ] as unknown as EntryRecord[],
    });

    expect(toAgentErrorView(turn.error!)).toMatchObject({
      retryable: true,
      failure: {
        reasonCode: category,
        context: { finishReason: raw ?? 'error' },
      },
    });
  });

  test.each(['provider_response_failure', 'pi_messages_response_failure'])(
    'preserves the terminal %s facts in the displayed failure',
    (type) => {
      const response = {
        message: '预扣费额度失败, 用户剩余额度: $1.032202, 需要预扣费额度: $1.299970',
        code: 'insufficient_user_quota',
        request_id: 'req-quota',
      };
      const responseBody = JSON.stringify(response);
      const terminal: AssistantMessage = {
        ...call('', 2000),
        provider: 'cherryin',
        model: 'openai/gpt-test',
        content: [],
        stopReason: 'error',
        errorMessage: `cherryin API error (403): ${responseBody}`,
        diagnostics: [
          {
            type: 'provider_response_failure',
            timestamp: 1,
            error: { name: 'EarlierError', code: 'server_error', message: 'Earlier failure' },
            details: { status: 503, body: 'Earlier response', retryable: true },
          },
          {
            type,
            timestamp: 2,
            error: { name: 'APIError', code: response.code, message: response.message },
            details:
              type === 'provider_response_failure'
                ? { status: 403, body: responseBody, retryable: false }
                : { statusCode: 403, body: response, retryable: false },
          },
          {
            type: 'transport_fallback',
            timestamp: 3,
            error: { name: 'TransportError', message: 'Recovered transport failure' },
          },
        ],
      };
      const turn = projectPiTurn({
        lane: { sessionId: 'session', slot: 0 },
        metadata,
        record: {
          id: 1,
          type: 'input',
          status: 'unanswered',
          reason: 'model_error',
          entry: 1,
        } as unknown as SubmissionRecord,
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
        ] as unknown as EntryRecord[],
      });

      expect(turn.status).toBe('failed');
      expect(piModelTerminalErrorAttributes(terminal)).toMatchObject({
        'error.category': 'quota',
        'error.category_signal': 'code',
      });
      expect(toAgentErrorView(turn.error!)).toEqual({
        code: 'EXECUTION_FAILED',
        message: terminal.errorMessage,
        // Manual retry stays available after the account limit is resolved.
        retryable: true,
        failure: {
          version: 1,
          reasonCode: 'quota',
          source: { layer: 'provider', code: 'insufficient_user_quota', name: 'APIError' },
          context: {
            providerId: 'cherryin',
            modelId: 'openai/gpt-test',
            statusCode: 403,
            finishReason: 'error',
            responseBody,
          },
        },
      });
    },
  );

  test.each([
    {
      failure: Object.assign(new Error('provider API error (503): upstream unavailable'), {
        status: 503,
      }),
      statusCode: 503,
      reasonCode: 'provider_unavailable',
      name: 'Error',
    },
    {
      failure: new ProviderAccountError('authorization', {
        detail: 'oauth_invalid_grant',
        statusCode: 400,
      }),
      statusCode: 400,
      reasonCode: 'auth',
      name: 'ProviderAccountError',
    },
    {
      failure: new ProviderAccountError('authorization', { statusCode: 403 }),
      statusCode: 403,
      reasonCode: 'permission',
      name: 'ProviderAccountError',
    },
    {
      failure: new Error('Catalog unavailable', {
        cause: Object.assign(new Error('private nested message'), { status: 401 }),
      }),
      statusCode: 401,
      reasonCode: 'auth',
      name: 'Error',
    },
  ])(
    'keeps the original status $statusCode through a setup error without a provider code',
    async ({ failure, statusCode, reasonCode, name }) => {
      const model: Model<Api> = {
        api: 'openai-responses',
        provider: 'provider',
        id: 'model',
        name: 'Model',
        baseUrl: '',
        contextWindow: 32768,
        maxTokens: 4096,
        input: ['text'],
        reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
      // Setup failures receive the same normalized diagnostic shape that Pi persists.
      let terminal: AssistantMessage | undefined;
      for await (const event of piDurableSetupError(model, failure, []))
        if (event.type === 'error') terminal = event.error;
      const turn = projectPiTurn({
        lane: { sessionId: 'session', slot: 0 },
        metadata,
        record: {
          id: 1,
          type: 'input',
          status: 'unanswered',
          reason: 'model_error',
          entry: 1,
        } as unknown as SubmissionRecord,
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
        ] as unknown as EntryRecord[],
      });

      const view = toAgentErrorView(turn.error!);
      expect(view.failure).toMatchObject({
        reasonCode,
        source: { layer: 'provider', code: 'provider_error', name },
        context: { statusCode },
      });
      expect(JSON.stringify(view)).not.toContain('private nested message');
    },
  );

  test.each([
    { api: 'cherry-image', statusCode: 403, retryable: false },
    { api: 'cherry-image', statusCode: 503, retryable: true },
    { api: 'cherry', statusCode: 403, retryable: false },
  ])('uses the tool failure only for a direct image scheduling error: %j', (scenario) => {
    const failure: RuntimeError = {
      code: 'image_provider_error',
      message: 'Provider rejected the image request.',
      name: 'APIError',
      origin: 'provider',
      retryable: scenario.retryable,
      context: {
        statusCode: scenario.statusCode,
        providerId: 'provider',
        modelId: 'image-model',
        responseBody: 'Sanitized provider response',
      },
    };
    const imageTool = {
      ...writeFile,
      ref: { source: 'builtin', capabilityId: 'image_generation' },
      providerName: DURABLE_IMAGE_TOOL_NAME,
    };
    const scheduled: AssistantMessage = {
      ...call('', 2000),
      api: scenario.api,
      content: [{ type: 'toolCall', id: 'call', name: DURABLE_IMAGE_TOOL_NAME, arguments: {} }],
    };
    const terminal: AssistantMessage = {
      ...scheduled,
      content: [],
      stopReason: 'error',
      errorMessage: 'The image request ended without a successful result.',
      timestamp: 2200,
    };
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata: { ...metadata, tools: [imageTool] },
      record: {
        id: 1,
        type: 'input',
        status: 'unanswered',
        reason: 'model_error',
        entry: 1,
      } as unknown as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [scheduled] },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: 'call',
              toolName: DURABLE_IMAGE_TOOL_NAME,
              content: [{ type: 'text', text: failure.message }],
              details: {
                kind: 'cherry.tool-result',
                ref: imageTool.ref,
                providerName: imageTool.providerName,
                displayName: 'Generate image',
                output: {
                  value: { status: 'error' },
                  artifacts: [],
                  failure: { scope: 'call', error: failure },
                },
              },
              isError: true,
              timestamp: 2100,
            },
          ],
        },
        { id: 4, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
      ] as unknown as EntryRecord[],
    });

    expect(turn.status).toBe('failed');
    if (scenario.api === 'cherry-image') {
      expect(turn.error).toEqual(failure);
      expect(toAgentErrorView(turn.error!)).toMatchObject({
        message: failure.message,
        retryable: failure.retryable,
        failure: {
          source: { layer: 'provider', code: failure.code, name: failure.name },
          context: failure.context,
        },
      });
    } else {
      expect(turn.error).toMatchObject({
        code: 'provider_error',
        message: terminal.errorMessage,
        retryable: true,
      });
    }
  });

  test('preserves upstream loaded tool names for search presentation', () => {
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: { id: 1, type: 'input', status: 'placed', entry: 1 } as unknown as SubmissionRecord,
      active: true,
      entries: [
        {
          id: 2,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...call('', 2000),
              content: [
                {
                  type: 'toolCall',
                  id: 'search',
                  name: 'tool_search',
                  arguments: { query: 'notes' },
                },
              ],
            },
          ],
        },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: 'search',
              toolName: 'tool_search',
              content: [{ type: 'text', text: 'Loaded 1 tool.' }],
              details: { loaded: ['mcp_notes'] },
              isError: false,
              timestamp: 2100,
            },
          ],
        },
      ] as unknown as EntryRecord[],
    });
    expect(turn.parts[0]).toMatchObject({
      type: 'tool',
      toolRef: { source: 'meta', name: 'tool_search' },
      state: 'output-available',
      output: { value: { loaded: ['mcp_notes'] } },
    });
  });

  const placed = {
    id: 1,
    type: 'input',
    status: 'placed',
    entry: 1,
  } as unknown as SubmissionRecord;

  function projectMessage(message: AssistantMessage, streaming: boolean, fullReasoning = false) {
    return projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      record: placed,
      metadata,
      active: true,
      fullReasoning,
      entries: streaming
        ? []
        : ([
            { id: 2, conversationId: 1, kind: 'pi.assistant', model: [message] },
          ] as unknown as EntryRecord[]),
      ...(streaming ? { partial: message } : {}),
    });
  }

  test.each([true, false])(
    'full detail reads retain all reasoning while streaming=%s',
    (streaming) => {
      const text = 'Earlier thoughts must remain readable.\n'.repeat(200);
      const message: AssistantMessage = {
        ...call('', 2000),
        content: [
          { type: 'thinking', thinking: text },
          { type: 'thinking', thinking: 'Continuation.' },
        ],
      };
      expect(projectMessage(message, streaming).parts[0]).toMatchObject({
        type: 'reasoning',
        text: '',
        hasText: true,
      });
      expect(projectMessage(message, streaming, true).parts[0]).toMatchObject({
        type: 'reasoning',
        text: `${text}\n\nContinuation.`,
        state: streaming ? 'streaming' : 'done',
      });
    },
  );

  test.each([true, false])(
    'joins consecutive reasoning summaries without truncating content while streaming=%s',
    (streaming) => {
      const message: AssistantMessage = {
        ...call('body', 2_000),
        api: 'openai-responses',
        content: [
          { type: 'thinking', thinking: 'Inspecting screenshot names' },
          { type: 'thinking', thinking: '正在核对截图中的玩家名称' },
          { type: 'thinking', thinking: '我按总伤害划分选手档位' },
          { type: 'text', text: 'The complete answer.' },
        ],
      };
      const turn = projectMessage(message, streaming, true);

      expect(turn.parts).toEqual([
        expect.objectContaining({
          type: 'reasoning',
          text: 'Inspecting screenshot names\n\n正在核对截图中的玩家名称\n\n我按总伤害划分选手档位',
          state: 'done',
        }),
        expect.objectContaining({ type: 'text', text: 'The complete answer.' }),
      ]);
      expect(message.content).toHaveLength(4);
    },
  );

  test.each([true, false])(
    'omits empty reasoning disclosures while retaining provider replay content, streaming=%s',
    (streaming) => {
      const message: AssistantMessage = {
        ...call('body', 2_000),
        api: 'openai-responses',
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'thinking', thinking: '', thinkingSignature: 'opaque-provider-replay' },
          { type: 'thinking', thinking: '\n \t' },
          { type: 'toolCall', id: 'js-call', name: 'javascript', arguments: { code: '1 + 1' } },
        ],
      };
      const turn = projectMessage(message, streaming);

      expect(turn.parts).toEqual([
        expect.objectContaining({
          type: 'tool',
          toolCallId: 'js-call',
          providerName: 'javascript',
        }),
      ]);
      expect(message.content[1]).toEqual({
        type: 'thinking',
        thinking: '',
        thinkingSignature: 'opaque-provider-replay',
      });
      expect(message.content).toHaveLength(4);
    },
  );

  test('keeps reasoning phases separated by tools and marks only the growing phase as streaming', () => {
    const message: AssistantMessage = {
      ...call('body', 2_000),
      content: [
        { type: 'thinking', thinking: 'Before the tool.' },
        call('body', 2_000).content[0]!,
        { type: 'thinking', thinking: 'After the tool.' },
        { type: 'thinking', thinking: 'More reasoning.' },
      ],
    };
    const turn = projectMessage(message, true, true);

    expect(turn.parts).toEqual([
      expect.objectContaining({ type: 'reasoning', text: 'Before the tool.', state: 'done' }),
      expect.objectContaining({ type: 'tool', toolCallId: 'call' }),
      expect.objectContaining({
        type: 'reasoning',
        text: 'After the tool.\n\nMore reasoning.',
        state: 'streaming',
      }),
    ]);
  });

  test('keeps a streaming reasoning indicator before the first summary text', () => {
    const message: AssistantMessage = {
      ...call('body', 2_000),
      content: [{ type: 'thinking', thinking: '' }],
    };
    const turn = projectMessage(message, true);

    expect(turn.hasAssistant).toBe(true);
    expect(turn.parts).toEqual([
      expect.objectContaining({ type: 'reasoning', state: 'streaming', text: '' }),
    ]);
  });

  test('keeps an empty streaming reasoning phase after a completed tool result', () => {
    const readDetails = jest.fn(() => ({
      kind: 'cherry.meta-tool-result',
      providerName: 'write_file',
      displayName: 'Write file',
      output: { value: 'Saved', artifacts: [] },
    }));
    const options: Parameters<typeof projectPiTurn>[0] = {
      lane: { sessionId: 'session', slot: 0 },
      record: placed,
      metadata,
      active: true,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('body', 2_000)] },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: 'call',
              toolName: 'write_file',
              get details() {
                return readDetails();
              },
              content: [{ type: 'text', text: 'Saved' }],
              isError: false,
              timestamp: 2_100,
            },
          ],
        },
      ] as unknown as EntryRecord[],
      partial: { ...call('body', 2_200), content: [{ type: 'thinking', thinking: '' }] },
    };

    const turn = projectPiTurn(options);
    expect(turn.parts).toEqual([
      expect.objectContaining({ type: 'tool', state: 'output-available' }),
      expect.objectContaining({ type: 'reasoning', state: 'streaming', text: '' }),
    ]);
    expect(turn.parts[0]).toHaveProperty('output.value', 'Saved');

    expect(readDetails).toHaveBeenCalled();
    readDetails.mockClear();
    const next = projectPiTurn({
      ...options,
      partial: { ...call('', 2_300), content: [{ type: 'text', text: 'Continuing' }] },
    });
    expect(next.parts[0]).toEqual(turn.parts[0]);
    expect(readDetails).not.toHaveBeenCalled();
  });

  test.each([true, false])(
    'keeps consecutive retry summaries in one phase while streaming=%s',
    (streaming) => {
      const earlier: AssistantMessage = {
        ...call('body', 2_000),
        content: [{ type: 'thinking', thinking: 'Earlier summary.' }],
        stopReason: 'error',
        errorMessage: 'The provider request failed.',
      };
      const retry: AssistantMessage = {
        ...call('body', 3_000),
        content: [
          { type: 'thinking', thinking: 'Retry summary.' },
          call('body', 3_000).content[0]!,
        ],
      };
      const turn = projectPiTurn({
        lane: { sessionId: 'session', slot: 0 },
        record: placed,
        metadata,
        active: true,
        fullReasoning: true,
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [earlier] },
          ...(streaming
            ? []
            : [{ id: 3, conversationId: 1, kind: 'pi.assistant', model: [retry] }]),
        ] as unknown as EntryRecord[],
        ...(streaming ? { partial: retry } : {}),
      });

      expect(turn.parts).toEqual([
        expect.objectContaining({
          id: 'pi:2:block:0',
          type: 'reasoning',
          text: 'Earlier summary.\n\nRetry summary.',
          state: 'done',
        }),
        expect.objectContaining({ type: 'tool', toolCallId: 'call' }),
      ]);
      expect(earlier.content[0]).toEqual({ type: 'thinking', thinking: 'Earlier summary.' });
      expect(retry.content[0]).toEqual({ type: 'thinking', thinking: 'Retry summary.' });
    },
  );

  test('keeps a visible reasoning phase active while its next summary is still empty', () => {
    const message: AssistantMessage = {
      ...call('body', 2_000),
      content: [
        { type: 'thinking', thinking: 'Received summary.' },
        { type: 'thinking', thinking: '' },
      ],
    };
    expect(projectMessage(message, true).parts).toEqual([
      expect.objectContaining({ type: 'reasoning', text: '', hasText: true, state: 'streaming' }),
    ]);
    expect(projectMessage(message, false).parts).toEqual([
      expect.objectContaining({ type: 'reasoning', text: '', hasText: true, state: 'done' }),
    ]);
  });

  test('recovered terminal inputs settle tool calls that have no result entry', () => {
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: {
        id: 1,
        type: 'input',
        status: 'unanswered',
        entry: 1,
        reason: 'interrupted',
      } as unknown as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('body', 2_000)] },
        {
          id: 3,
          conversationId: 1,
          kind: 'cherry.codemode-artifacts',
          data: {
            callId: 'call',
            artifacts: [
              {
                ref: { kind: 'managed-file', fileEntryId: 'file' },
                name: 'saved.txt',
                mediaType: 'text/plain',
                kind: 'created',
              },
            ],
          },
        },
      ] as unknown as EntryRecord[],
    });
    expect(turn.status).toBe('interrupted');
    expect(turn.parts[0]).toMatchObject({
      type: 'tool',
      state: 'interrupted',
      input: { filename: 'notes.md', content: 'body' },
      output: { value: { status: 'interrupted' }, artifacts: [] },
    });
    expect(turn.parts[1]).toMatchObject({ type: 'file', name: 'saved.txt' });
  });

  test('a failed script keeps the JavaScript capability and reports the error its output ends with', () => {
    const scriptText = `Script failed\nOutput:\n${'line\n'.repeat(100)}Script error:\nSyntaxError: unexpected token`;
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata: {
        ...metadata,
        tools: [
          {
            ...writeFile,
            ref: { source: 'builtin', capabilityId: 'run_js' },
            providerName: 'run_js',
            displayName: 'Run JavaScript',
          },
        ],
      },
      record: { id: 1, type: 'input', status: 'placed', entry: 1 } as unknown as SubmissionRecord,
      active: true,
      entries: [
        {
          id: 2,
          conversationId: 1,
          kind: 'pi.assistant',
          model: [
            {
              ...call('', 2000),
              content: [
                {
                  type: 'toolCall',
                  id: 'script',
                  name: 'codemode',
                  arguments: { code: 'const = 1' },
                },
              ],
            },
          ],
        },
        {
          id: 3,
          conversationId: 1,
          kind: 'pi.tool-result',
          data: { diagnostics: [] },
          model: [
            {
              role: 'toolResult',
              toolCallId: 'script',
              toolName: 'codemode',
              content: [{ type: 'text', text: scriptText }],
              // What the capability's afterTool hook stores for every script, failed or not.
              details: {
                kind: 'cherry.tool-result',
                ref: { source: 'builtin', capabilityId: 'run_js' },
                providerName: 'codemode',
                displayName: 'Run JavaScript',
                output: {
                  value: { output: scriptText, details: { calls: [] } },
                  modelValue: scriptText,
                  artifacts: [],
                },
              },
              isError: true,
              timestamp: 2100,
            },
          ],
        },
      ] as unknown as EntryRecord[],
    });
    const part = turn.parts[0];
    if (part?.type !== 'tool') throw new Error('Expected a tool part');
    expect(part).toMatchObject({
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      providerName: 'codemode',
      displayName: 'Run JavaScript',
      state: 'error',
    });
    // The reason is a bounded tail, so the error survives long output ahead of it.
    expect(part.error?.message.endsWith('Script error:\nSyntaxError: unexpected token')).toBe(true);
    expect(part.error!.message.length).toBeLessThan(scriptText.length);
    // The protocol accepts an error tool part only with the error result shape.
    expect(toAgentMessagePart(part)).toMatchObject({
      state: 'error',
      output: { value: { status: 'error' }, artifacts: [] },
    });
  });

  test.each(['script', ''])(
    'projects a durable Code Mode MCP receipt with parent ID %p',
    (parentId) => {
      const assistant: AssistantMessage = {
        ...call('', 2_000),
        content: [{ type: 'toolCall', id: parentId, name: 'codemode', arguments: { code: '' } }],
      };
      const data = {
        parentCallId: parentId,
        callId: `${parentId}/c1`,
        ref: { source: 'mcp', serverId: 'server', rawToolName: 'lookup' },
        providerName: 'mcp_lookup',
        displayName: 'Lookup',
        input: {},
        output: { value: 'done', artifacts: [] },
      };
      const turn = projectTerminal(assistant, {
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [assistant] },
          { id: 3, conversationId: 1, kind: 'cherry.codemode-mcp-result', data },
        ] as unknown as EntryRecord[],
      });
      const receipt = turn.parts.find((part) => part.id === 'pi:3:mcp-result');
      if (receipt?.type !== 'tool') throw new Error('Expected a nested MCP receipt');
      const projected = toAgentMessagePart(receipt);
      expect(projected).toMatchObject({
        id: 'pi:3:mcp-result',
        type: 'dynamic-tool',
        toolCallId: data.callId,
        output: data.output,
      });
      if (parentId) {
        expect(projected).toHaveProperty('parentToolCallId', parentId);
      } else {
        expect(receipt).not.toHaveProperty('parentToolCallId');
        expect(projected).not.toHaveProperty('parentToolCallId');
      }
    },
  );

  test('live child status is progress, never a final tool output', () => {
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata: {
        ...metadata,
        tools: [
          writeFile,
          {
            ...writeFile,
            ref: { source: 'mcp' as const, serverId: 'server', rawToolName: 'lookup' },
            providerName: 'mcp_lookup_0ab12cd',
            displayName: 'lookup',
          },
        ],
      },
      active: true,
      record: { id: 1, type: 'input', status: 'placed', entry: 1 } as unknown as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('body', 2000)] },
      ] as unknown as EntryRecord[],
      nestedToolsByParent: new Map([
        ['other', [{ id: 'other-child', name: 'write_file', args: '{}', status: 'pending' }]],
        [
          'call',
          [
            { id: 'child', name: 'write_file', args: '{}', status: 'running' },
            { id: 'remote', name: 'mcp_lookup_0ab12cd', args: '{}', status: 'ok' },
          ],
        ],
      ]),
    });
    const part = turn.parts[0];
    if (part?.type !== 'tool') throw new Error('Expected a tool part');
    // The client translates built-in names; an MCP alias carries its display name.
    expect(part.progress).toEqual({
      calls: [
        { id: 'child', name: 'write_file', args: '{}', status: 'running' },
        { id: 'remote', name: 'mcp_lookup_0ab12cd', title: 'lookup', args: '{}', status: 'ok' },
      ],
    });
    expect(turn.parts[0]).not.toHaveProperty('output');
  });

  test('streams a bounded file preview instead of the growing tool input', () => {
    const record = {
      id: 1,
      type: 'input',
      status: 'placed',
      entry: 1,
    } as unknown as SubmissionRecord;
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      record,
      metadata,
      entries: [],
      active: true,
      partial: call('# Notes\nfirst line', 2_000),
    });
    expect(turn.parts).toEqual([
      expect.objectContaining({
        type: 'tool',
        state: 'input-streaming',
        inputPreview: { text: '# Notes\nfirst line', truncated: false, name: 'notes.md' },
      }),
    ]);
    expect(turn.parts[0]).not.toHaveProperty('input');
    expect(turn.timing).toEqual({ startedAt: 2_000, tools: [] });
  });

  test('settled calls keep their input and time each tool from its monotonic duration', () => {
    const record = {
      id: 1,
      type: 'input',
      status: 'done',
      entry: 1,
      answer: 4,
    } as unknown as SubmissionRecord;
    const entries = [
      { id: 2, conversationId: 1, kind: 'pi.assistant', model: [call('body', 2_000, 500)] },
      {
        id: 3,
        conversationId: 1,
        kind: 'pi.tool-result',
        data: { diagnostics: [] },
        model: [
          {
            role: 'toolResult',
            toolCallId: 'call',
            toolName: 'write_file',
            content: [{ type: 'text', text: 'saved' }],
            isError: false,
            timestamp: 4_000,
            durationMs: 300,
          },
        ],
      },
      {
        id: 4,
        conversationId: 1,
        kind: 'pi.assistant',
        model: [
          {
            ...call('unused', 5_000, 1_000),
            content: [{ type: 'text', text: 'Done' }],
            stopReason: 'stop',
          },
        ],
      },
    ] as unknown as EntryRecord[];
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      record,
      metadata,
      entries,
    });
    expect(turn.status).toBe('completed');
    expect(turn.parts[0]).toEqual(
      expect.objectContaining({
        type: 'tool',
        input: { filename: 'notes.md', content: 'body' },
      }),
    );
    expect(turn.parts[0]).not.toHaveProperty('inputPreview');
    expect(turn.timing).toEqual({
      startedAt: 2_000,
      completedAt: 6_000,
      tools: [{ toolCallId: 'call', toolName: 'write_file', startedAt: 3_700, completedAt: 4_000 }],
    });
  });
});

describe('terminal provider reason parity', () => {
  const metadataBody = { content_filter_results: { hate: { filtered: false } } };
  const metadataText = JSON.stringify(metadataBody);
  type Scenario = {
    label: string;
    reason: AiFailureReason;
    code?: string;
    message?: string;
    body?: JsonValue;
    rawStopReason?: string;
    status?: JsonValue;
    statusCode?: JsonValue;
    expectedStatusCode?: number;
    forgedReason?: boolean;
  };
  const scenarios: Scenario[] = [
    { label: 'metadata in message', message: metadataText, reason: 'unknown' },
    { label: 'metadata in string body', body: metadataText, reason: 'unknown' },
    { label: 'metadata in object body', body: metadataBody, reason: 'unknown' },
    { label: 'neutral control', reason: 'unknown' },
    {
      label: 'metadata with 503',
      body: metadataBody,
      status: 503,
      expectedStatusCode: 503,
      reason: 'provider_unavailable',
    },
    {
      label: 'metadata with ECONNREFUSED',
      body: metadataBody,
      code: 'ECONNREFUSED',
      reason: 'network',
    },
    { label: 'explicit safety code', code: 'content_filter', reason: 'content_filter' },
    {
      label: 'metadata with no_response',
      body: metadataBody,
      code: 'no_response',
      reason: 'network',
    },
    {
      label: 'metadata with stream_disconnected',
      body: metadataBody,
      code: 'stream_disconnected',
      reason: 'network',
    },
    {
      label: 'metadata with server_error',
      body: metadataBody,
      code: 'server_error',
      reason: 'provider_unavailable',
    },
    {
      label: 'only network prose',
      body: metadataBody,
      message: 'Network request failed',
      reason: 'network',
    },
    {
      label: 'only stream prose',
      body: metadataBody,
      message: 'Stream ended unexpectedly',
      reason: 'stream_interrupted',
    },
    { label: 'timeout prose', message: 'Request timed out', reason: 'timeout' },
    {
      label: 'TLS evidence refines a generic transport code',
      code: 'no_response',
      message: 'Self-signed certificate',
      reason: 'proxy_tls',
    },
    {
      label: 'quota evidence refines forbidden status',
      code: 'forbidden',
      status: 403,
      expectedStatusCode: 403,
      body: { error: { message: 'Quota exhausted', content_filter_results: {} } },
      reason: 'quota',
    },
    {
      label: 'OpenAI authentic safety',
      rawStopReason: 'content_filter',
      message: 'Provider finish_reason: content_filter',
      reason: 'content_filter',
    },
    {
      label: 'Google authentic safety',
      rawStopReason: 'SAFETY',
      message: 'Provider stopped with: SAFETY',
      reason: 'content_filter',
    },
    {
      label: 'Google authentic recitation',
      rawStopReason: 'RECITATION',
      message: 'Provider stopped with: RECITATION',
      reason: 'content_filter',
    },
    ...[
      'PROHIBITED_CONTENT',
      'IMAGE_PROHIBITED_CONTENT',
      'IMAGE_RECITATION',
      'IMAGE_SAFETY',
      'BLOCKLIST',
      'SPII',
    ].map((rawStopReason): Scenario => ({
      label: `Google safety finish ${rawStopReason}`,
      rawStopReason,
      reason: 'content_filter',
    })),
    ...[' CoNtEnT-FiLtEr ', ' CONTENT_FILTER ', ' safety ', ' recitation '].map(
      (rawStopReason): Scenario => ({
        label: `exact normalized raw ${rawStopReason}`,
        rawStopReason,
        reason: 'content_filter',
      }),
    ),
    ...['content_filter_results', 'OTHER', 'private safety description'].map(
      (rawStopReason): Scenario => ({
        label: `non-safety raw ${rawStopReason}`,
        rawStopReason,
        reason: 'unknown',
      }),
    ),
    { label: 'near-match code', code: 'content_filter_results', reason: 'unknown' },
    {
      label: 'auth code beats safety and status',
      code: 'authentication_error',
      rawStopReason: 'SAFETY',
      status: 503,
      expectedStatusCode: 503,
      reason: 'auth',
    },
    {
      label: 'exact safety finish beats generic transport code and TLS prose',
      code: 'no_response',
      rawStopReason: 'SAFETY',
      message: 'Self-signed certificate',
      reason: 'content_filter',
    },
    {
      label: 'quota prose refines forbidden status',
      code: 'forbidden',
      status: 403,
      expectedStatusCode: 403,
      message: 'Quota exhausted',
      reason: 'quota',
    },
    { label: 'bare forbidden', code: 'forbidden', reason: 'unknown' },
    {
      label: 'forbidden yields to safety',
      code: 'forbidden',
      rawStopReason: 'SAFETY',
      reason: 'content_filter',
    },
    { label: 'forged upstream reason', forgedReason: true, reason: 'unknown' },
    {
      label: 'missing provider code',
      code: undefined,
      status: '503',
      expectedStatusCode: 503,
      reason: 'provider_unavailable',
    },
    {
      label: 'placeholder provider code',
      code: 'runtime_error',
      status: '503',
      expectedStatusCode: 503,
      reason: 'provider_unavailable',
    },
    {
      label: 'string statusCode',
      statusCode: '503',
      expectedStatusCode: 503,
      reason: 'provider_unavailable',
    },
    { label: 'status lower boundary', status: 100, expectedStatusCode: 100, reason: 'unknown' },
    {
      label: 'status upper boundary',
      status: 599,
      expectedStatusCode: 599,
      reason: 'provider_unavailable',
    },
    ...[99, 600, 503.5, 'not numeric', '', '   ', Number.NaN, Number.POSITIVE_INFINITY].map(
      (status): Scenario => ({
        label: `invalid status ${String(status)}`,
        status,
        reason: 'unknown',
      }),
    ),
    {
      label: 'invalid statusCode does not fall back to status',
      statusCode: '',
      status: 503,
      reason: 'unknown',
    },
    {
      label: 'null statusCode falls back to status',
      statusCode: null,
      status: '503',
      expectedStatusCode: 503,
      reason: 'provider_unavailable',
    },
  ];

  describe.each(['provider_response_failure', 'pi_messages_response_failure'])('%s', (type) => {
    test.each(scenarios)('$label → $reason at both layers', (scenario) => {
      const code = 'code' in scenario ? scenario.code : 'provider_error';
      const terminal: AssistantMessage = {
        ...call('', 2000),
        content: [],
        stopReason: 'error',
        errorMessage: scenario.message ?? 'The provider request failed.',
        rawStopReason: scenario.rawStopReason,
        diagnostics: [
          {
            type,
            timestamp: 1,
            error: {
              name: 'ProviderError',
              code,
              message: 'The diagnostic request failed.',
              ...(scenario.forgedReason ? { reasonCode: 'content_filter' } : {}),
            },
            details: {
              ...(scenario.statusCode !== undefined ? { statusCode: scenario.statusCode } : {}),
              ...(scenario.status !== undefined ? { status: scenario.status } : {}),
              ...(scenario.body !== undefined ? { body: scenario.body } : {}),
            },
          },
        ],
        ...(scenario.forgedReason ? { reasonCode: 'content_filter' } : {}),
      };
      const turn = projectPiTurn({
        lane: { sessionId: 'session', slot: 0 },
        metadata,
        record: {
          id: 1,
          type: 'input',
          status: 'unanswered',
          reason: 'model_error',
          entry: 1,
        } as unknown as SubmissionRecord,
        entries: [
          { id: 2, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
        ] as unknown as EntryRecord[],
      });
      const view = JSON.parse(JSON.stringify(toAgentErrorView(turn.error!)));
      const attributes = piModelTerminalErrorAttributes(terminal);
      // Check both values together so a passing equality cannot hide a shared wrong decision.
      expect([view.failure.reasonCode, attributes['error.category']]).toEqual([
        scenario.reason,
        scenario.reason,
      ]);
      expect(turn.status).toBe('failed');
      expect(view).toMatchObject({
        code: 'EXECUTION_FAILED',
        message: terminal.errorMessage,
        retryable: true,
        failure: {
          version: 1,
          source: {
            layer: 'provider',
            code: code === undefined || code === 'runtime_error' ? 'provider_error' : code,
            name: 'ProviderError',
          },
          context: {
            providerId: 'provider',
            modelId: 'model',
            finishReason: scenario.rawStopReason?.trim() ?? 'error',
          },
        },
      });
      if (scenario.body !== undefined)
        expect(view.failure.context.responseBody).toBe(
          typeof scenario.body === 'string' ? scenario.body : JSON.stringify(scenario.body),
        );
      expect(view.failure.context.statusCode).toBe(scenario.expectedStatusCode);
      expect(attributes['http.status_code']).toBe(scenario.expectedStatusCode);
      expect(attributes['error.retry_scope']).toBe('automatic');
      expect(JSON.stringify(attributes)).not.toContain('private');
    });
  });

  test('a recovered earlier failure does not mark a successful terminal answer', () => {
    const terminal: AssistantMessage = {
      ...call('', 2000),
      content: [{ type: 'text', text: 'Recovered' }],
      stopReason: 'stop',
      diagnostics: [
        {
          type: 'provider_response_failure',
          timestamp: 1,
          error: { code: 'content_filter', message: 'Earlier filtered attempt' },
        },
      ],
    };
    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata,
      record: {
        id: 1,
        type: 'input',
        status: 'done',
        entry: 1,
        answer: 2,
      } as unknown as SubmissionRecord,
      entries: [
        { id: 2, conversationId: 1, kind: 'pi.assistant', model: [terminal] },
      ] as unknown as EntryRecord[],
    });
    expect(turn.error).toBeNull();
    expect(piModelTerminalErrorAttributes(terminal)).toEqual({});
  });

  test('keeps the original body and source when parsed data refines a generic 429', () => {
    const normalized = normalizeAiError({
      code: 'RATE_LIMITED',
      message: 'Request rejected',
      responseBody: 'Too many requests',
      statusCode: 429,
      isRetryable: false,
      data: { error: { code: 'insufficient_quota', message: 'private diagnostic' } },
    });
    const view = toAgentErrorView(normalized);
    expect(view).toMatchObject({
      retryable: false,
      failure: {
        reasonCode: 'quota',
        source: { code: 'RATE_LIMITED' },
        context: {
          responseBody: 'Too many requests',
          providerError: { code: 'insufficient_quota' },
        },
      },
    });
    expect(JSON.stringify(view)).not.toContain('private diagnostic');
  });

  test('normalization discards an upstream forged reason before host projection', () => {
    const normalized = normalizeAiError({
      code: 'provider_error',
      message: 'Request failed',
      reasonCode: 'content_filter',
    });
    expect(normalized).not.toHaveProperty('reasonCode');
    expect(toAgentErrorView(normalized).failure?.reasonCode).toBe('unknown');
  });
});

test('reuses committed projection across partial frames without retaining merged reasoning or tool state', () => {
  const committed: AssistantMessage = {
    ...call('Saved content', 2_000),
    content: [
      ...call('Saved content', 2_000).content,
      { type: 'thinking', thinking: 'Saved phase' },
    ],
    usage: { ...usage, input: 10 },
  };
  const options = {
    lane: { sessionId: 'session', slot: 0 },
    metadata,
    stored: readPiSubmission(metadata),
    record: { id: 1, type: 'input', status: 'placed', entry: 1 } as SubmissionRecord,
    entries: [{ id: 2, kind: 'pi.assistant', model: [committed] }] as unknown as EntryRecord[],
    active: true,
    fullReasoning: true,
  };
  const readWeb = jest.spyOn(webResponse, 'readPiWebResult');
  const readError = jest.spyOn(modelError, 'readPiTerminalError');
  const parseInput = jest.spyOn(RuntimeJsonValueSchema, 'parse');
  try {
    const settled = projectPiTurn({ ...options, active: false });
    expect(settled.parts[0]).toMatchObject({ state: 'interrupted' });
    expect(projectPiTurn(options).parts[1]).toBe(settled.parts[1]);
    for (const text of ['First partial', 'Second partial']) {
      const partial: AssistantMessage = {
        ...call('', 3_000),
        content: [{ type: 'thinking', thinking: text }],
      };
      const turn = projectPiTurn({ ...options, entries: [...options.entries], partial });
      expect(turn.parts[0]).toMatchObject({ state: 'input-available' });
      expect(turn.parts[0]).not.toHaveProperty('output');
      expect(turn.parts[1]).toMatchObject({ text: `Saved phase\n\n${text}`, state: 'streaming' });
      expect(turn.parts[1]).not.toBe(settled.parts[1]);
      expect(turn.usage?.inputTokens).toBe(10);
    }
    expect(parseInput).toHaveBeenCalledTimes(1);
    expect(readWeb.mock.calls.filter(([message]) => message === committed)).toHaveLength(1);
    expect(readError.mock.calls.filter(([message]) => message === committed)).toHaveLength(1);
    expect(settled.parts[1]).toMatchObject({ text: 'Saved phase', state: 'done' });

    const updated = {
      ...committed,
      content: [{ type: 'text', text: 'Replacement' }],
    } satisfies AssistantMessage;
    const replaced = projectPiTurn({
      ...options,
      entries: [{ ...options.entries[0]!, model: [updated] }],
    });
    expect(replaced.parts).toEqual([
      { id: 'pi:2:block:0', type: 'text', text: 'Replacement', state: 'done' },
    ]);
    expect(readWeb).toHaveBeenCalledWith(updated);
  } finally {
    readWeb.mockRestore();
    readError.mockRestore();
    parseInput.mockRestore();
  }
});

test('merges adjacent Anthropic text within each assistant message across partial frames', () => {
  const committed: AssistantMessage = {
    ...call('', 2_000),
    api: 'anthropic-messages',
    content: [
      { type: 'text', text: 'Saved' },
      { type: 'text', text: ' answer' },
    ],
  };
  const partial: AssistantMessage = {
    ...committed,
    timestamp: 3_000,
    content: [
      { type: 'text', text: 'Live' },
      { type: 'text', text: ' answer' },
      { type: 'thinking', thinking: '' },
      { type: 'text', text: 'Next phase' },
    ],
  };
  const options = {
    lane: { sessionId: 'session', slot: 0 },
    metadata,
    record: { id: 1, type: 'input', status: 'placed', entry: 1 } as SubmissionRecord,
    entries: [{ id: 2, kind: 'pi.assistant', model: [committed] }] as unknown as EntryRecord[],
    partial,
    active: true,
  };
  const first = projectPiTurn(options);
  expect(first.parts).toEqual([
    { id: 'pi:2:block:0', type: 'text', text: 'Saved answer', state: 'done' },
    { id: 'pi:live:1:block:0', type: 'text', text: 'Live answer', state: 'streaming' },
    { id: 'pi:live:1:block:3', type: 'text', text: 'Next phase', state: 'streaming' },
  ]);

  partial.content.push({ type: 'text', text: ' continues' });
  const latest = projectPiTurn(options);
  expect(latest.parts[0]).toBe(first.parts[0]);
  expect(latest.parts[1]).not.toBe(first.parts[1]);
  const projectView = (turn: typeof first) =>
    projectDurableHostTurn({
      ...turn,
      metadata: {
        userParts: [],
        referencedFileEntryIds: [],
        hasHistoryBeforeActiveTurn: false,
        inferenceSnapshot: {
          version: 1,
          model: {
            uniqueModelId: 'provider::model',
            providerId: 'provider',
            modelId: 'model',
            name: 'Model',
          },
          tools: [],
          parameters: {},
        },
      },
    }).assistant!;
  const firstView = projectView(first);
  const latestView = projectView(latest);
  expect(latestView.parts[0]).toBe(firstView.parts[0]);
  expect(latestView.parts[1]).not.toBe(firstView.parts[1]);
  expect(latest.parts.map((part) => (part.type === 'text' ? part.text : undefined))).toEqual([
    'Saved answer',
    'Live answer',
    'Next phase continues',
  ]);
  expect(first.parts[2]).toHaveProperty('text', 'Next phase');
});

test('live reasoning carries no text while live and settled tool inputs remain complete', () => {
  const text = '思考'.repeat(20_000);
  const code = 'const data = [];'.repeat(10_000);
  const message: AssistantMessage = {
    ...call('', 2_000),
    content: [
      { type: 'thinking', thinking: text },
      { type: 'toolCall', id: 'script', name: 'codemode', arguments: { code } },
    ],
  };
  const options = {
    lane: { sessionId: 'session', slot: 0 },
    metadata,
    record: { id: 1, type: 'input', status: 'placed', entry: 1 } as unknown as SubmissionRecord,
    entries: [
      { id: 2, conversationId: 1, kind: 'pi.assistant', model: [message] },
    ] as unknown as EntryRecord[],
  };
  const live = projectPiTurn({ ...options, active: true });
  expect(live.parts[0]).toMatchObject({ type: 'reasoning', text: '', hasText: true });
  expect(live.parts[1]).toHaveProperty('input.code', code);
  const settled = projectPiTurn({ ...options, active: false });
  expect(settled.parts[0]).toMatchObject({ text });
  expect(settled.parts[1]).toHaveProperty('input.code', code);
  expect(message.content[0]).toHaveProperty('thinking', text);
  expect(message.content[1]).toHaveProperty('arguments.code', code);
});

test('restores precise web groups and falls back to released failure records', () => {
  const clientFailure = (failureGroup: string, webFailureGroup?: string) => ({
    role: 'toolResult',
    details: {
      ...writeFile,
      kind: 'cherry.tool-result',
      failureGroup,
      webFailureGroup,
      output: {
        value: null,
        artifacts: [],
        failure: {
          scope: 'tool',
          error: { code: 'failed', message: 'Failed.', retryable: false, origin: 'tool' },
        },
      },
    },
  });
  const nativeFailure = (failureGroup?: string) => ({
    role: 'assistant',
    diagnostics: [
      {
        type: 'cherry.web',
        details: { version: 1, failed: true, sources: [], texts: [], failureGroup },
      },
    ],
  });
  const groups = (...model: unknown[]) => failedPiToolGroups([{ model } as unknown as EntryRecord]);
  expect(groups(clientFailure('web', 'web:exa'), nativeFailure('web:openai'))).toEqual([
    'web:exa',
    'web:openai',
  ]);
  expect(groups(clientFailure('web'))).toEqual(['web']);
  expect(groups(nativeFailure())).toEqual(['web']);
});

describe('web policy persistence', () => {
  const configuration = {
    version: 2,
    model: { providerId: 'p', modelId: 'm' },
    instructions: '',
    options: {},
    tools: [],
  };
  const readiness = { clientSearchAvailable: true, clientFetchAvailable: false };
  const webRoutes = { search: 'none', fetch: 'server' };

  test.each([
    [1, true],
    [1, false],
    [2, true],
    [2, false],
  ] as const)('normalizes legacy web policy in version %s (legacy %s)', (version, legacy) => {
    const parsed = PiConfigurationSchema.parse({
      ...configuration,
      version,
      webTools: { ...readiness, modelToolsPreferred: legacy },
      webRoutes,
    });
    expect(parsed.version).toBe(2);
    expect(parsed.webTools).toEqual({
      ...readiness,
      modelTools: legacy ? 'preferred' : 'fallback',
    });
    expect(parsed.webRoutes).toEqual(webRoutes);
    const equivalent = PiConfigurationSchema.parse({
      ...configuration,
      webTools: { ...readiness, modelTools: legacy ? 'preferred' : 'fallback' },
      webRoutes,
    });
    expect(parsed).toEqual(equivalent);
  });

  test.each(['preferred', 'fallback', 'disabled'])(
    'round-trips each three-state policy and removes the legacy selector (%s)',
    (modelTools) => {
      const parsed = PiConfigurationSchema.parse({
        ...configuration,
        webTools: { ...readiness, modelTools, modelToolsPreferred: false },
        webRoutes,
      });
      expect(parsed.webTools).toEqual({ ...readiness, modelTools });
      expect(parsed.webRoutes).toEqual(webRoutes);
      expect(PiConfigurationSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    },
  );

  test.each(['preferred', 'fallback', 'disabled'] as const)(
    'persists the v2 fields required by the embedded runtime for %s',
    (modelTools) => {
      const routes = modelTools === 'disabled' ? { search: 'none', fetch: 'client' } : webRoutes;
      const parsed = PiConfigurationSchema.parse({
        ...configuration,
        webTools: { ...readiness, modelTools },
        webRoutes: routes,
      });
      const saved = serializePiConfiguration(parsed);
      expect(saved.webTools).toEqual({
        ...readiness,
        modelTools,
        modelToolsPreferred: modelTools === 'preferred',
      });
      expect(saved.webRoutes).toEqual(routes);
      expect(PiConfigurationSchema.parse(saved)).toEqual(parsed);
    },
  );

  test('round-trips the frozen native failure group', () => {
    const routes = { ...webRoutes, nativeFailureGroup: 'web:anthropic' };
    const parsed = PiConfigurationSchema.parse({ ...configuration, webRoutes: routes });
    const saved = serializePiConfiguration(parsed);
    expect(saved.webRoutes).toEqual(routes);
    expect(PiConfigurationSchema.parse(saved).webRoutes).toEqual(routes);
  });

  test('defaults a missing selector only inside a present policy', () => {
    const absent = PiConfigurationSchema.parse(configuration);
    expect(absent).not.toHaveProperty('webTools');
    expect(PiConfigurationSchema.parse({ ...configuration, webRoutes })).toMatchObject({
      webRoutes,
    });
    expect(PiConfigurationSchema.parse({ ...configuration, webRoutes })).not.toHaveProperty(
      'webTools',
    );
    expect(absent.webRoutes).toBeUndefined();
    const present = PiConfigurationSchema.parse({ ...configuration, webTools: readiness });
    expect(present.webTools).toEqual({ ...readiness, modelTools: 'preferred' });
    expect(present.webRoutes).toBeUndefined();
  });

  test('prefers a valid enum and rejects malformed enums despite legacy fallback', () => {
    expect(
      PiConfigurationSchema.parse({
        ...configuration,
        webTools: { ...readiness, modelTools: 'disabled', modelToolsPreferred: true },
      }).webTools?.modelTools,
    ).toBe('disabled');
    for (const modelTools of [null, '', 'preferred ', ' fallback', true, false, 0, 1, [], {}]) {
      expect(() =>
        PiConfigurationSchema.parse({
          ...configuration,
          webTools: { ...readiness, modelTools, modelToolsPreferred: true },
        }),
      ).toThrow();
    }
    for (const webTools of [
      { ...readiness, modelTools: 'disabled', modelToolsPreferred: null },
      { modelTools: 'disabled', clientSearchAvailable: true },
      { ...readiness, clientFetchAvailable: 1 },
    ])
      expect(() => PiConfigurationSchema.parse({ ...configuration, webTools })).toThrow();
  });
});

test('preserves call details and subject on a failed codemode tool result', () => {
  const callMessage: AssistantMessage = {
    ...call('', 2_000),
    content: [
      {
        type: 'toolCall',
        id: 'call-codemode-fail',
        name: 'codemode',
        arguments: { code: 'return 1;' },
      },
    ],
  };
  const failedCalls = [
    { id: 1, name: 'write_file', subject: { path: 'notes/a.md' }, args: '{}', status: 'ok' },
  ];
  const entries = [
    {
      id: 2,
      conversationId: 1,
      kind: 'pi.assistant',
      model: [callMessage],
    } as unknown as EntryRecord,
    {
      id: 3,
      conversationId: 1,
      kind: ToolResultEntry.kind,
      data: { diagnostics: [] },
      model: [
        {
          role: 'toolResult',
          toolCallId: 'call-codemode-fail',
          toolName: 'codemode',
          isError: true,
          content: [{ type: 'text', text: 'Script timed out' }],
          details: {
            kind: 'cherry.tool-result',
            ref: { source: 'builtin', capabilityId: 'run_js' },
            providerName: 'codemode',
            displayName: 'JavaScript',
            output: {
              value: { output: 'Script timed out', details: { calls: failedCalls } },
              artifacts: [],
            },
          },
        },
      ],
    } as unknown as EntryRecord,
  ];
  const projected = projectPiTurn({
    lane: { sessionId: 'session', slot: 0 },
    metadata,
    active: false,
    record: { id: 1, type: 'input', status: 'done', entry: 1, answer: 3 } as SubmissionRecord,
    entries,
  });
  expect(projected.parts[0]).toMatchObject({
    type: 'tool',
    state: 'error',
    output: {
      value: {
        status: 'error',
        details: { calls: failedCalls },
      },
      artifacts: [],
    },
  });
});
