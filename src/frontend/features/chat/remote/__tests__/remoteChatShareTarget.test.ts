import type { CatalogCursor } from '@/frontend/appShell/conversation';
import type { RemoteConversationSession } from '@/frontend/appShell/conversation/remote';

import { prepareRemoteChatSelection, remoteChatShareTarget } from '../remoteChatShareTarget';

const mockPrepareAvatar = jest.fn();

jest.mock('../../share/prepareExportAgentAvatar', () => ({
  prepareExportAgentAvatar: (...args: unknown[]) => mockPrepareAvatar(...args),
}));

function createSession(
  snapshot: { title?: string; assistantName?: string; messages: [] },
  agentId?: string,
  prepareImpl?: () => Promise<{ title?: string; assistantName?: string; messages: [] }>,
) {
  return {
    ref: { source: { kind: 'desktop', connectionId: 'conn-1' }, sessionId: 'sess-1' },
    state: {
      getSnapshot: () => ({ agentId }),
    },
    history: {
      prepareSelection: jest.fn(prepareImpl ?? (async () => snapshot)),
      openLatest: jest.fn(),
    },
  } as unknown as RemoteConversationSession;
}

beforeEach(() => {
  mockPrepareAvatar.mockReset().mockResolvedValue({ kind: 'image', base64: 'QUFBQQ==' });
});

test('attaches remote assistant name and resolves dark-mode digest before light fallback', async () => {
  const session = createSession({ title: 'Remote chat', messages: [] });
  const lightDigest = 'a'.repeat(64);
  const darkDigest = 'd'.repeat(64);
  const peekAgentAvatarUri = jest.fn(() => undefined);
  const readAgentAvatar = jest.fn(async (digest: string) =>
    digest === darkDigest ? 'file:///cache/dark.webp' : 'file:///cache/light.webp',
  );
  const target = remoteChatShareTarget(session, {
    catalog: { listAgents: jest.fn(), peekAgentAvatarUri, readAgentAvatar },
    colorScheme: 'dark',
    assistant: {
      name: 'Desktop Bot',
      emoji: '🤖',
      remoteAvatar: { mediaType: 'image/webp', lightDigest, darkDigest },
    },
  });
  const signal = new AbortController().signal;
  const result = await target.prepareSelection(['m1'], signal);
  expect(peekAgentAvatarUri).toHaveBeenCalledWith(darkDigest);
  expect(readAgentAvatar).toHaveBeenCalledWith(darkDigest, signal);
  expect(mockPrepareAvatar).toHaveBeenCalledWith(
    { emoji: '🤖', avatarUri: 'file:///cache/dark.webp' },
    signal,
  );
  expect(result).toEqual({
    title: 'Remote chat',
    assistantName: 'Desktop Bot',
    assistantAvatar: { kind: 'image', base64: 'QUFBQQ==' },
    messages: [],
  });
});

test('reads latest context after history selection settles and paginates catalog when agent is not yet loaded', async () => {
  let loadedAssistant:
    | {
        name: string;
        emoji: string;
        remoteAvatar?: { mediaType: 'image/webp'; lightDigest: string };
      }
    | undefined;
  const session = createSession({ title: 'Remote chat', messages: [] }, 'agent-2', async () => {
    loadedAssistant = { name: 'Loaded Mid-Flight', emoji: '🦊' };
    return { title: 'Remote chat', messages: [] };
  });
  const signal = new AbortController().signal;
  const midFlight = await prepareRemoteChatSelection(session, ['m1'], signal, {
    readContext: () => ({ assistant: loadedAssistant, colorScheme: 'light' }),
  });
  expect(midFlight.assistantName).toBe('Loaded Mid-Flight');
  expect(mockPrepareAvatar).toHaveBeenCalledWith({ emoji: '🦊', avatarUri: undefined }, signal);

  mockPrepareAvatar.mockClear();
  const digest = 'e'.repeat(64);
  const listAgents = jest
    .fn()
    .mockResolvedValueOnce({
      items: [{ id: 'agent-1', name: 'Other' }],
      next: 'cursor-2' as CatalogCursor,
    })
    .mockResolvedValueOnce({
      items: [
        {
          id: 'agent-2',
          name: 'Catalog Bot',
          emoji: '🐙',
          remoteAvatar: { mediaType: 'image/webp', lightDigest: digest },
        },
      ],
    });
  const sessionCold = createSession({ title: 'Remote chat', messages: [] }, 'agent-2');
  const fromCatalog = await prepareRemoteChatSelection(sessionCold, ['m1'], signal, {
    catalog: {
      listAgents,
      peekAgentAvatarUri: () => 'file:///cache/catalog.webp',
      readAgentAvatar: jest.fn(),
    },
    readContext: () => ({ assistant: undefined, colorScheme: 'light' }),
  });
  expect(listAgents).toHaveBeenCalledTimes(2);
  expect(fromCatalog.assistantName).toBe('Catalog Bot');
  expect(mockPrepareAvatar).toHaveBeenCalledWith(
    { emoji: '🐙', avatarUri: 'file:///cache/catalog.webp' },
    signal,
  );
});

test('prefers an already-resolved themed avatar URI without reading light fallback unless the primary file fails', async () => {
  const session = createSession({ title: 'Remote chat', messages: [] });
  const peekAgentAvatarUri = jest.fn();
  const readAgentAvatar = jest.fn();
  const target = remoteChatShareTarget(session, {
    catalog: { listAgents: jest.fn(), peekAgentAvatarUri, readAgentAvatar },
    colorScheme: 'dark',
    assistant: {
      name: 'Desktop Bot',
      emoji: '🤖',
      avatarUri: 'file:///cache/dark-avatar.webp',
      remoteAvatar: {
        mediaType: 'image/webp',
        lightDigest: 'a'.repeat(64),
        darkDigest: 'c'.repeat(64),
      },
    },
  });
  const signal = new AbortController().signal;
  await target.prepareSelection(['m1'], signal);
  expect(readAgentAvatar).not.toHaveBeenCalled();
  expect(mockPrepareAvatar).toHaveBeenCalledTimes(1);
  expect(mockPrepareAvatar).toHaveBeenCalledWith(
    { emoji: '🤖', avatarUri: 'file:///cache/dark-avatar.webp' },
    signal,
  );
});

test('falls back to light remote avatar when cached dark avatar file is unreadable', async () => {
  mockPrepareAvatar
    .mockResolvedValueOnce({ kind: 'emoji', value: '🤖' })
    .mockResolvedValueOnce({ kind: 'image', base64: 'TElHSFQ=' });
  const session = createSession({ title: 'Remote chat', messages: [] });
  const lightDigest = 'a'.repeat(64);
  const darkDigest = 'c'.repeat(64);
  const readAgentAvatar = jest.fn(async () => 'file:///cache/light-avatar.webp');
  const target = remoteChatShareTarget(session, {
    catalog: { listAgents: jest.fn(), peekAgentAvatarUri: () => undefined, readAgentAvatar },
    colorScheme: 'dark',
    assistant: {
      name: 'Desktop Bot',
      emoji: '🤖',
      avatarUri: 'file:///cache/broken-dark.webp',
      remoteAvatar: { mediaType: 'image/webp', lightDigest, darkDigest },
    },
  });
  const signal = new AbortController().signal;
  const result = await target.prepareSelection(['m1'], signal);
  expect(readAgentAvatar).toHaveBeenCalledWith(lightDigest, signal);
  expect(mockPrepareAvatar).toHaveBeenNthCalledWith(
    1,
    { emoji: '🤖', avatarUri: 'file:///cache/broken-dark.webp' },
    signal,
  );
  expect(mockPrepareAvatar).toHaveBeenNthCalledWith(
    2,
    { emoji: '🤖', avatarUri: 'file:///cache/light-avatar.webp' },
    signal,
  );
  expect(result.assistantAvatar).toEqual({ kind: 'image', base64: 'TElHSFQ=' });
});

test('falls back to emoji when remote avatar fetch fails', async () => {
  mockPrepareAvatar.mockResolvedValueOnce({ kind: 'emoji', value: '🤖' });
  const session = createSession({ title: 'Remote chat', messages: [] });
  const target = remoteChatShareTarget(session, {
    catalog: {
      listAgents: jest.fn(),
      peekAgentAvatarUri: () => undefined,
      readAgentAvatar: async () => {
        throw new Error('offline');
      },
    },
    assistant: {
      name: 'Desktop Bot',
      emoji: '🤖',
      remoteAvatar: { mediaType: 'image/webp', lightDigest: 'b'.repeat(64) },
    },
  });
  const signal = new AbortController().signal;
  const result = await target.prepareSelection(['m1'], signal);
  expect(mockPrepareAvatar).toHaveBeenCalledWith({ emoji: '🤖', avatarUri: undefined }, signal);
  expect(result.assistantAvatar).toEqual({ kind: 'emoji', value: '🤖' });
});

test('readSelectableIds skips scheduled-run-report marker rows while keeping assistant relay replies', async () => {
  const dispose = jest.fn();
  const session = createSession({ title: 'Remote chat', messages: [] });
  (session.history.openLatest as jest.Mock).mockResolvedValue({
    initial: {
      items: [
        {
          key: 'marker-1',
          completeness: 'complete',
          state: 'success',
          display: {
            id: 'marker-1',
            role: 'user',
            status: 'success',
            data: {
              parts: [
                {
                  type: 'data-scheduled-run-report',
                  data: {
                    taskId: 'task-1',
                    taskName: 'Daily Digest',
                    runId: 'run-1',
                    firedAt: '2026-09-11T08:00:00.000Z',
                  },
                },
              ],
            },
          },
        },
        {
          key: 'relay-1',
          completeness: 'complete',
          state: 'success',
          display: {
            id: 'relay-1',
            role: 'assistant',
            status: 'success',
            data: { parts: [{ type: 'text', text: 'Digest summary' }] },
          },
        },
      ],
    },
    read: jest.fn(),
    dispose,
  });

  const target = remoteChatShareTarget(session);
  const selectable = await target.readSelectableIds!(new AbortController().signal);
  expect(selectable).toEqual(['relay-1']);
  expect(dispose).toHaveBeenCalledTimes(1);
});
