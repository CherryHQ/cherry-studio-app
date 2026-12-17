import { z, ZodError } from 'zod';

import { RuntimeCorruptLaneError, type RuntimeDurableTurn } from '../../runtime';
import { DurableTurnMetadataSchema, projectDurableHostTurn } from '../durableHostProjection';

function turn(overrides: Partial<RuntimeDurableTurn>): RuntimeDurableTurn {
  return {
    identity: { sessionId: 'session', slot: 0, turnId: 'turn', requestId: 'turn' },
    userMessageId: 'user',
    assistantMessageId: 'assistant',
    inputBoundary: 'pi:1',
    answerBoundary: 'pi:2',
    status: 'completed',
    hasAssistant: true,
    usage: null,
    error: null,
    createdAt: 1_000,
    updatedAt: 9_000,
    parts: [{ id: 'answer', type: 'text', text: 'Done', state: 'done' }],
    metadata: {
      userParts: [{ id: 'question', type: 'text', text: 'Run it', state: 'done' }],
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
        parameters: {},
        tools: [],
      },
    },
    ...overrides,
  };
}

describe('durable message timing', () => {
  test('pre-workspace metadata remains unbound instead of inheriting a later Session binding', () => {
    expect(DurableTurnMetadataSchema.parse(turn({}).metadata).workspaceFolderId).toBeNull();
  });

  test.each(['queued', 'running', 'completed'] as const)(
    'a %s answer does not display a provider attempt as a terminal failure',
    (status) => {
      const projected = projectDurableHostTurn(
        turn({
          status,
          error: {
            code: 'provider_error',
            message: 'Request timed out',
            retryable: true,
            origin: 'provider',
          },
        }),
      );
      expect(projected.turn.error).toBeNull();
      expect(projected.assistant?.parts).toEqual([
        expect.objectContaining({ type: 'text', text: 'Done' }),
      ]);
      expect(projected.assistant?.status).toBe(
        status === 'running' ? 'streaming' : status === 'queued' ? 'pending' : 'success',
      );
    },
  );

  test.each(['failed', 'interrupted'] as const)(
    'a %s answer displays the final provider failure',
    (status) => {
      const projected = projectDurableHostTurn(
        turn({
          status,
          error: {
            code: 'provider_error',
            message: 'Request timed out',
            retryable: true,
            origin: 'provider',
          },
        }),
      );
      expect(projected.turn.error).toMatchObject({ code: 'EXECUTION_FAILED', retryable: true });
      expect(projected.assistant?.parts.at(-1)).toMatchObject({
        type: 'data-error',
        data: { code: 'EXECUTION_FAILED', retryable: true },
      });
    },
  );

  test('projects the scheduled retry deadline and clears it when the retry is in flight', () => {
    const retryAt = Date.parse('2026-12-11T12:00:00.000Z');
    expect(
      projectDurableHostTurn(turn({ status: 'running', isRetrying: true, retryAt })).turn,
    ).toMatchObject({ status: 'running', isRetrying: true, retryAt: '2026-12-11T12:00:00.000Z' });
    expect(
      projectDurableHostTurn(turn({ status: 'running', isRetrying: true })).turn,
    ).toMatchObject({ isRetrying: true, retryAt: null });
    expect(projectDurableHostTurn(turn({ status: 'running', retryAt })).turn).toMatchObject({
      isRetrying: false,
      retryAt: null,
    });
  });

  test.each([NaN, Infinity])('clears a non-finite retry deadline (%s)', (retryAt) => {
    expect(
      projectDurableHostTurn(turn({ status: 'running', isRetrying: true, retryAt })).turn.retryAt,
    ).toBeNull();
  });

  test('a parked turn stays running and explicitly clears its pause when resumed', () => {
    expect(projectDurableHostTurn(turn({ status: 'running', isPaused: true })).turn).toMatchObject({
      status: 'running',
      isPaused: true,
      endedAt: null,
    });
    expect(projectDurableHostTurn(turn({ status: 'running' })).turn.isPaused).toBe(false);
  });

  test('a stopped answer retains its output and retryable status without an execution error', () => {
    const projected = projectDurableHostTurn(
      turn({
        status: 'cancelled',
        error: {
          code: 'aborted',
          message: 'The Agent run ended without an answer.',
          retryable: false,
          origin: 'runtime',
        },
      }),
    );
    expect(projected.turn).toMatchObject({
      status: 'cancelled',
      error: null,
      endedAt: expect.any(String),
    });
    expect(projected.assistant).toMatchObject({
      status: 'cancelled',
      parts: [{ type: 'text', text: 'Done' }],
    });
  });
  test('projects native usage and failures into the aligned transcript contract', () => {
    const { user, assistant } = projectDurableHostTurn(
      turn({
        status: 'failed',
        usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15, reasoningTokens: 2 },
        error: { code: 'PROVIDER_ERROR', message: 'Request failed', retryable: true },
        parts: [
          {
            id: 'tool',
            type: 'tool',
            toolCallId: 'call',
            toolRef: { source: 'builtin', capabilityId: 'agents' },
            providerName: 'agent_get',
            displayName: 'Get Agent',
            state: 'output-available',
            input: {},
            output: { value: { ok: true }, artifacts: [] },
          },
          {
            id: 'file',
            type: 'file',
            ref: { kind: 'managed-file', fileEntryId: 'file' },
            mediaType: 'text/plain',
            name: 'result.txt',
            purpose: 'artifact',
          },
        ],
      }),
    );
    expect(user).not.toHaveProperty('usage');
    expect(assistant).not.toHaveProperty('usage');
    expect(assistant?.stats).toEqual({ inputTokens: 12, outputTokens: 3, totalTokens: 15 });
    expect(assistant?.parts).toEqual([
      expect.objectContaining({ type: 'dynamic-tool', toolName: 'agent_get', title: 'Get Agent' }),
      expect.objectContaining({ type: 'file', filename: 'result.txt' }),
      expect.objectContaining({
        type: 'data-error',
        data: expect.objectContaining({ message: 'Request failed' }),
      }),
    ]);
  });

  test('restores tool execution and approval-wait spans for the processing duration', () => {
    const { assistant } = projectDurableHostTurn(
      turn({
        timing: {
          startedAt: 2_000,
          completedAt: 10_000,
          tools: [
            { toolCallId: 'call', toolName: 'write_file', startedAt: 6_000, completedAt: 7_000 },
          ],
          approvals: [
            {
              approvalId: 'approval',
              toolCallId: 'call',
              toolName: 'Write file',
              startedAt: 3_000,
              completedAt: 6_000,
            },
          ],
        },
      }),
    );
    expect(assistant?.stats?.runtimeTiming).toEqual({
      startedAt: 2_000,
      completedAt: 10_000,
      spans: [
        {
          id: 'approval:approval',
          kind: 'approval-wait',
          approvalId: 'approval',
          toolCallId: 'call',
          toolName: 'Write file',
          startedAt: 3_000,
          completedAt: 6_000,
        },
        {
          id: 'tool:call',
          kind: 'tool-execution',
          toolCallId: 'call',
          toolName: 'write_file',
          startedAt: 6_000,
          completedAt: 7_000,
        },
      ],
    });
  });

  test('a running turn has an open wall clock and a queued input has no timing', () => {
    expect(
      projectDurableHostTurn(turn({ status: 'running', timing: { startedAt: 2_000, tools: [] } }))
        .assistant?.stats?.runtimeTiming,
    ).toEqual({ startedAt: 2_000, spans: [] });
    expect(projectDurableHostTurn(turn({ status: 'queued' })).assistant?.stats).toBeNull();
  });

  test('preserves the original question createdAt while keeping the new turn time on the answer', () => {
    const questionCreatedAt = '2026-12-03T04:45:00.000Z';
    const answerCreatedAt = Date.parse('2026-12-03T04:56:00.000Z');
    const base = turn({});
    const projected = projectDurableHostTurn(
      turn({
        createdAt: answerCreatedAt,
        updatedAt: answerCreatedAt,
        metadata: {
          ...(base.metadata as Record<string, unknown>),
          userCreatedAt: questionCreatedAt,
        },
      }),
    );
    expect(projected.user.createdAt).toBe(questionCreatedAt);
    expect(projected.assistant?.createdAt).toBe('2026-12-03T04:56:00.000Z');
    expect(projected.turn.startedAt).toBe('2026-12-03T04:56:00.000Z');
  });
});

test('durable userParts retain the snapshot and reject ambiguous carriers before recovery', () => {
  const metadata = turn({}).metadata as Record<string, unknown>;
  const quoted = {
    id: 'p',
    type: 'text',
    text: 'Request',
    state: 'done',
    quotes: [
      { id: 'q', sourceMessageId: '00000000-0000-7000-8000-000000000001', text: 'Snapshot' },
    ],
    quoteAuthor: { role: 'assistant' },
  };
  expect(DurableTurnMetadataSchema.parse({ ...metadata, userParts: [quoted] }).userParts).toEqual([
    quoted,
  ]);
  expect(
    DurableTurnMetadataSchema.safeParse({ ...metadata, userParts: [quoted, quoted] }).success,
  ).toBe(false);
  expect(() =>
    projectDurableHostTurn(turn({ metadata: { ...metadata, retainedParts: [quoted] } })),
  ).toThrow(RuntimeCorruptLaneError);
});

test('validates mutable runtime parts and turn metadata at the projection boundary', () => {
  const source = {
    id: 'source',
    type: 'source-url',
    sourceId: 'search-1',
    url: 'https://example.com',
  } satisfies RuntimeDurableTurn['parts'][number];
  const current = turn({ parts: [source] });
  const first = projectDurableHostTurn(current);
  source.url = 'https://example.org';
  const next = projectDurableHostTurn(current);
  expect(first.assistant?.parts[0]).toHaveProperty('url', 'https://example.com');
  expect(next.assistant?.parts[0]).toHaveProperty('url', 'https://example.org');

  source.url = 'not a URL';
  for (const invalid of [current, { ...current, metadata: {} }]) {
    expect(() => projectDurableHostTurn(invalid)).toThrow(RuntimeCorruptLaneError);
    try {
      projectDurableHostTurn(invalid);
    } catch (error) {
      expect((error as Error).cause).toBeInstanceOf(ZodError);
      expect((error as RuntimeCorruptLaneError).schemaIssue).toMatch(/^[a-zA-Z0-9_.:|-]+$/);
    }
  }
});

test('summarizes Zod schema paths on RuntimeCorruptLaneError while masking opaque container keys', () => {
  const schema = z.object({
    toolRef: z.object({ name: z.string().min(1) }),
    input: z.object({ secretUserKey: z.number() }),
  });
  const parsed = schema.safeParse({
    toolRef: { name: '' },
    input: { secretUserKey: 'private user text' },
  });
  expect(parsed.success).toBe(false);
  if (parsed.success) throw new Error('Expected schema validation to fail.');

  const corrupt = new RuntimeCorruptLaneError('Durable turn metadata failed schema validation.', {
    cause: parsed.error,
  });
  expect(corrupt.schemaIssue).toBe('toolRef.name:too_small|input._:invalid_type');
});

test('projects Auto switchingModelName onto turn view and resolvedAutoModel onto assistant view', () => {
  const projected = projectDurableHostTurn(
    turn({
      status: 'running',
      switchingModelName: 'GPT-5 Mini',
      resolvedAutoModel: {
        uniqueModelId: 'cherryai-subscription::gpt-5-mini',
        providerId: 'cherryai-subscription',
        modelId: 'gpt-5-mini',
        name: 'GPT-5 Mini',
      },
    }),
  );

  expect(projected.turn.switchingModelName).toBe('GPT-5 Mini');
  expect(projected.assistant?.modelId).toBe('cherryai-subscription::gpt-5-mini');
  expect(projected.assistant?.inferenceSnapshot).toEqual({
    status: 'supported',
    snapshot: expect.objectContaining({
      model: {
        uniqueModelId: 'cherryai-subscription::gpt-5-mini',
        providerId: 'cherryai-subscription',
        modelId: 'gpt-5-mini',
        name: 'GPT-5 Mini',
      },
    }),
  });
});
