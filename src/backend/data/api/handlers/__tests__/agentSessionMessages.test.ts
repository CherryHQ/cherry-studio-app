import { DataApiService } from '@/backend/data/DataApiService';
import type { AgentSessionMessageService } from '@/backend/data/services/AgentSessionMessageService';
import type { ApiImplementation } from '@/shared/data/api/types';

import { createAgentSessionMessageHandlers } from '../agentSessionMessages';

describe('agent session message handlers', () => {
  test('routes backup stats ahead of a previously registered session detail route', async () => {
    const stats = { totalUserTurns: 1200, sessionUserTurns: 50 };
    const readBackupTurnStats = jest.fn(async () => stats);
    const handlers = createAgentSessionMessageHandlers({
      readBackupTurnStats,
    } as unknown as AgentSessionMessageService);
    const detail = jest.fn();
    const api = new DataApiService({
      lazyGroups: [
        {
          prefixes: ['agent-sessions'],
          load: () =>
            ({
              '/agent-sessions/:id': { GET: detail, PATCH: jest.fn(), DELETE: jest.fn() },
            }) as Partial<ApiImplementation>,
        },
        { prefixes: ['agent-sessions'], load: () => handlers as Partial<ApiImplementation> },
      ],
    });
    await expect(
      api.get('/agent-sessions/backup-turn-stats', { query: { sessionId: 's' } }),
    ).resolves.toEqual(stats);
    expect(readBackupTurnStats).toHaveBeenCalledWith('s', undefined);
    expect(detail).not.toHaveBeenCalled();
  });

  test('parses pagination and delegates the parent session id', async () => {
    const service = {
      listByCursor: jest.fn(async () => ({ items: [] })),
    };
    const handlers = createAgentSessionMessageHandlers(
      service as unknown as AgentSessionMessageService,
    );

    await handlers['/agent-sessions/:sessionId/messages'].GET({
      params: { sessionId: 'session-1' },
      query: { cursor: '100:message-1', limit: '25' as never },
    });

    expect(service.listByCursor).toHaveBeenCalledWith('session-1', {
      cursor: '100:message-1',
      limit: 25,
    });
  });

  test.each([
    ['true', true],
    ['false', false],
    [false, false],
  ] as const)(
    'passes the explicit deferToolOutputs query %s as a boolean',
    async (deferToolOutputs, expected) => {
      const listByCursor = jest.fn(async () => ({ items: [] }));
      const handlers = createAgentSessionMessageHandlers({
        listByCursor,
      } as unknown as AgentSessionMessageService);
      await handlers['/agent-sessions/:sessionId/messages'].GET({
        params: { sessionId: 'session-1' },
        query: { deferToolOutputs },
      });
      expect(listByCursor).toHaveBeenCalledWith('session-1', { deferToolOutputs: expected });
    },
  );

  test('validates tool output identities and propagates cancellation before and after the read', async () => {
    const detail = { output: { value: 'complete', artifacts: [] } };
    const readToolOutput = jest.fn(async () => detail);
    const handlers = createAgentSessionMessageHandlers({
      readToolOutput,
    } as unknown as AgentSessionMessageService);
    const handler =
      handlers['/agent-sessions/:sessionId/messages/:messageId/tool-outputs/:toolCallId'].GET;
    const params = { sessionId: 'session-1', messageId: 'message-1', toolCallId: '' };
    const query = { partId: 'part-1' };
    const controller = new AbortController();
    await expect(handler({ params, query, signal: controller.signal })).resolves.toBe(detail);
    expect(readToolOutput).toHaveBeenCalledWith({ ...params, ...query }, controller.signal);
    await expect(handler({ params })).resolves.toBe(detail);
    expect(readToolOutput).toHaveBeenLastCalledWith(params);

    readToolOutput.mockClear();
    await expect(handler({ params, query: { partId: '' } })).rejects.toMatchObject({
      name: 'ZodError',
    });
    const aborted = AbortSignal.abort();
    await expect(handler({ params, signal: aborted })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(readToolOutput).not.toHaveBeenCalled();

    readToolOutput.mockImplementationOnce(async () => {
      controller.abort();
      return detail;
    });
    await expect(handler({ params, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  test('routes percent-encoded and empty tool call IDs to the same lookup', async () => {
    const output = { value: 'complete', artifacts: [] };
    const readToolOutput = jest.fn(async () => ({ output }));
    const handlers = createAgentSessionMessageHandlers({
      readToolOutput,
    } as unknown as AgentSessionMessageService);
    const api = new DataApiService({
      lazyGroups: [
        { prefixes: ['agent-sessions'], load: () => handlers as Partial<ApiImplementation> },
      ],
    });
    const query = { partId: 'part-1' };
    const endpoint = '/agent-sessions/session-1/messages/message-1/tool-outputs';
    for (const [segment, toolCallId] of [
      ['call%2F1', 'call/1'],
      ['', ''],
    ] as const) {
      await expect(api.get(`${endpoint}/${segment}`, { query })).resolves.toEqual({ output });
      expect(readToolOutput).toHaveBeenLastCalledWith({
        sessionId: 'session-1',
        messageId: 'message-1',
        toolCallId,
        ...query,
      });
    }
  });

  test('reads session resources and rejects an already-cancelled query', async () => {
    const resources = { dispatches: [], files: [{ fileEntryId: 'artifact' }] };
    const service = { readResources: jest.fn(async () => resources) };
    const handlers = createAgentSessionMessageHandlers(
      service as unknown as AgentSessionMessageService,
    );
    const handler = handlers['/agent-sessions/:sessionId/messages/resources'].GET;
    const params = { sessionId: 'session-1' };
    const controller = new AbortController();
    controller.abort();

    await expect(handler({ params, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(service.readResources).not.toHaveBeenCalled();
    await expect(handler({ params })).resolves.toBe(resources);
    expect(service.readResources).toHaveBeenCalledWith('session-1');

    const active = new AbortController();
    await expect(handler({ params, signal: active.signal })).resolves.toBe(resources);
    expect(service.readResources).toHaveBeenLastCalledWith('session-1', active.signal);
  });

  test('resolves assistantAvatarUri for selection and transcript reads when agentAvatars is provided', async () => {
    const selection = {
      assistantName: 'Agent',
      assistantAvatar: 'agent-avatar-file:1.webp',
      session: { id: 'session-1' },
      messages: [],
    };
    const service = {
      readSelection: jest.fn(async () => selection),
      readTranscript: jest.fn(async () => selection),
    };
    const avatars = {
      resolveUri: jest.fn(async () => 'file:///docs/agent-avatars/1.webp'),
    };
    const handlers = createAgentSessionMessageHandlers(
      service as unknown as AgentSessionMessageService,
      avatars,
    );

    await expect(
      handlers['/agent-sessions/:sessionId/messages/selection'].GET({
        params: { sessionId: 'session-1' },
        query: { ids: ['m1'] },
      }),
    ).resolves.toEqual({
      ...selection,
      assistantAvatarUri: 'file:///docs/agent-avatars/1.webp',
    });
    expect(avatars.resolveUri).toHaveBeenCalledWith('agent-avatar-file:1.webp');

    await expect(
      handlers['/agent-sessions/:sessionId/messages/transcript'].GET({
        params: { sessionId: 'session-1' },
      }),
    ).resolves.toEqual({
      ...selection,
      assistantAvatarUri: 'file:///docs/agent-avatars/1.webp',
    });
  });
});
