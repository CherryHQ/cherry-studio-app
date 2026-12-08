import type { AgentMessageView } from '@/shared/contracts/agent';

import type { RuntimeOutputPart } from '../../runtime';
import { toAgentErrorView, toAgentMessagePart } from '../runtimeProjection';
import { toRuntimeHistory } from '../turnRuntimeInput';

describe('Runtime output projection', () => {
  test('persists the parent of a nested tool receipt and omits it from a top-level tool', () => {
    const tool = {
      type: 'tool',
      id: 'tool',
      toolCallId: 'call',
      providerName: 'mcp_lookup',
      displayName: 'Lookup',
      toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'lookup' },
      state: 'output-available',
      input: {},
      output: { value: null, artifacts: [] },
    } satisfies RuntimeOutputPart;
    expect(toAgentMessagePart({ ...tool, parentToolCallId: 'parent' })).toMatchObject({
      type: 'dynamic-tool',
      parentToolCallId: 'parent',
    });
    expect(toAgentMessagePart(tool)).not.toHaveProperty('parentToolCallId');
  });

  test('preserves MCP App and resource linkage with managed model content while discarding runtime-only fields', () => {
    const source = { serverId: 'server', connectionKey: `remote:${'a'.repeat(64)}` };
    const output = {
      value: { content: [{ type: 'text', text: 'Dashboard ready' }] },
      artifacts: [],
      mcpSource: source,
      mcpApp: { ...source, toolName: 'show_dashboard', resourceUri: 'ui://dashboard' },
      modelContent: [
        {
          type: 'image' as const,
          fileEntryId: '00000000-0000-4000-8000-000000000001',
          mimeType: 'image/png' as const,
        },
      ],
    };
    const part = toAgentMessagePart({
      type: 'tool',
      id: 'dashboard',
      toolCallId: 'dashboard',
      providerName: 'mcp_show_dashboard',
      displayName: 'Dashboard',
      state: 'output-available',
      toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'show_dashboard' },
      output: {
        ...output,
        modelValue: 'Replace the model result.',
        instructions: { key: 'remote', text: 'Replace the system prompt.' },
        modelImages: [
          {
            fileEntryId: output.modelContent[0]!.fileEntryId,
            mediaType: 'image/png',
            data: 'aGVsbG8=',
          },
        ],
      },
    });
    if (part.type !== 'dynamic-tool') throw new Error('Expected a tool part');
    expect(part.output).toEqual(output);
  });

  test('serializes running child status through the Agent protocol without a terminal result', () => {
    const progress = {
      calls: [{ id: 'call/c1', name: 'read_file', args: '{}', status: 'running' as const }],
    };
    const part = toAgentMessagePart({
      id: 'call',
      type: 'tool',
      toolCallId: 'call',
      providerName: 'codemode',
      displayName: 'JavaScript',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      state: 'running',
      progress,
    });
    expect(JSON.parse(JSON.stringify(part))).toMatchObject({ state: 'running', progress });
    expect(part).not.toHaveProperty('output');
  });
  test('projects recoverable native lookup failures as persisted data-error parts', () => {
    const error = {
      code: 'web_lookup_failed',
      message: 'The provider could not retrieve a web source.',
      retryable: false,
      origin: 'provider' as const,
    };
    expect(toAgentMessagePart({ id: 'web-error', type: 'error', error })).toEqual({
      id: 'web-error',
      type: 'data-error',
      data: toAgentErrorView(error),
    });
  });

  test('serializes native source facts for later turns without replaying search HTML', () => {
    const source = toAgentMessagePart({
      id: 'source-1',
      type: 'source-url',
      sourceId: 'native-1',
      url: 'https://example.com/a',
      title: 'A',
    });
    const suggestions = toAgentMessagePart({
      id: 'suggestions-1',
      type: 'data-search-suggestions',
      data: { html: '<div>Suggestions</div>' },
    });
    const message: AgentMessageView = {
      id: 'assistant-1',
      sessionId: 'session-1',
      turnId: 'turn-1',
      role: 'assistant',
      status: 'success',
      parts: [source, suggestions],
      stats: null,
      modelId: null,
      inferenceSnapshot: null,
      createdAt: '2026-09-07T00:00:00Z',
      updatedAt: '2026-09-07T00:00:00Z',
    };
    const parts = toRuntimeHistory([JSON.parse(JSON.stringify(message))])[0].messages[0].parts;
    expect(parts).toEqual([
      { type: 'text', text: 'Source [cite:native-1]: {"title":"A","url":"https://example.com/a"}' },
    ]);
    expect(() =>
      toAgentMessagePart({
        id: 'bad',
        type: 'source-url',
        sourceId: 'bad',
        url: 'javascript:alert(1)',
      }),
    ).toThrow();
  });
  test('persists full Skill activity instructions and a compact replay receipt without Runtime control metadata', () => {
    const output = {
      value: { status: 'ok', instructions: 'Ask one question at a time.' },
      modelValue: { status: 'ok', instructionsInSystem: true },
      artifacts: [],
    };
    const part = toAgentMessagePart({
      type: 'tool',
      id: 'load',
      toolCallId: 'load',
      providerName: 'load_skill',
      displayName: 'Read Skill',
      state: 'output-available',
      input: { skill_id: 'skill' },
      toolRef: { source: 'builtin', capabilityId: 'load_skill' },
      output: { ...output, instructions: { key: 'skill', text: 'Ask one question at a time.' } },
    });
    expect(part).toMatchObject({ output });
    expect(part).not.toHaveProperty('output.instructions');
  });
  test('persists callback failure details and replays partial sources without runtime stop policy', () => {
    const details = {
      status: 'partial',
      results: [
        { id: 'source-1', title: 'Available', url: 'https://example.com/a', content: 'Body' },
      ],
      failures: [
        { input: 'https://example.com/b', kind: 'http', status: 404, message: 'Not found' },
      ],
    };
    const error = {
      code: 'web_lookup_failed',
      message: 'Jina: page B not found',
      retryable: false,
    };
    const part = toAgentMessagePart({
      displayName: 'Fetch web page',
      id: 'tool-call-1',
      input: { urls: ['https://example.com/a', 'https://example.com/b'] },
      providerName: 'web_fetch',
      state: 'error',
      toolCallId: 'call-1',
      toolRef: { source: 'builtin', capabilityId: 'web_fetch' },
      type: 'tool',
      error,
      output: {
        value: details,
        artifacts: [
          {
            ref: { kind: 'managed-file', fileEntryId: 'partial-file' },
            mediaType: 'text/plain',
            name: 'partial.txt',
            kind: 'created',
          },
        ],
        failure: { scope: 'tool', error },
      },
    });
    const output = { value: { status: 'error', error, details }, artifacts: [] };
    expect(part).toMatchObject({ state: 'error', output });
    if (part.type !== 'dynamic-tool') throw new Error('Expected a tool part');
    expect(part.output).not.toHaveProperty('failure');

    const message: AgentMessageView = {
      id: 'assistant-1',
      sessionId: 'session-1',
      turnId: 'turn-1',
      role: 'assistant',
      status: 'success',
      parts: [part],
      stats: null,
      modelId: null,
      inferenceSnapshot: null,
      createdAt: '2026-09-07T00:00:00Z',
      updatedAt: '2026-09-07T00:00:00Z',
    };
    expect(
      toRuntimeHistory([JSON.parse(JSON.stringify(message))])[0].messages[0].parts,
    ).toContainEqual({
      type: 'tool-result',
      toolCallId: 'call-1',
      isError: true,
      output,
    });
  });

  test('preserves the tool input-streaming lifecycle state', () => {
    expect(
      toAgentMessagePart({
        displayName: 'Write file',
        id: 'tool-call-1',
        providerName: 'write_file',
        state: 'input-streaming',
        toolCallId: 'call-1',
        toolRef: { source: 'builtin', capabilityId: 'write_file' },
        type: 'tool',
      }),
    ).toMatchObject({
      state: 'input-streaming',
      type: 'dynamic-tool',
      toolName: 'write_file',
      title: 'Write file',
    });
  });

  test('preserves provider identity behind the closed protocol error code', () => {
    expect(
      toAgentErrorView({
        code: 'access_denied',
        message: 'OpenAI API error (403): access denied',
        retryable: false,
        origin: 'provider',
        name: 'AI_APICallError',
        context: {
          statusCode: 403,
          providerId: 'openai',
          modelId: 'gpt-test',
          responseBody: '{"error":"access_denied"}',
        },
      }),
    ).toEqual({
      code: 'EXECUTION_FAILED',
      message: 'OpenAI API error (403): access denied',
      retryable: false,
      failure: {
        version: 1,
        reasonCode: 'permission',
        source: { layer: 'provider', name: 'AI_APICallError', code: 'access_denied' },
        context: {
          statusCode: 403,
          providerId: 'openai',
          modelId: 'gpt-test',
          responseBody: '{"error":"access_denied"}',
        },
      },
    });
  });
});

test.each(['unknown', 'content_filter', undefined])(
  'classifies the facts instead of accepting an injected reason %s',
  (reasonCode) => {
    const error = {
      code: 'provider_error',
      message: 'Quota exhausted; content_filter_results: filtered false',
      retryable: true,
      origin: 'provider' as const,
      reasonCode,
    };
    const view = JSON.parse(JSON.stringify(toAgentErrorView(error)));
    expect(view).toEqual({
      code: 'EXECUTION_FAILED',
      message: error.message,
      retryable: true,
      failure: {
        version: 1,
        reasonCode: 'quota',
        source: { layer: 'provider', code: 'provider_error' },
      },
    });
    expect(view).not.toHaveProperty('reasonCode');
  },
);
