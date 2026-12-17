import type { RemoteConversationSession } from '@/frontend/appShell/conversation/remote';

import { remoteChatShareTarget } from '../remoteChatShareTarget';

const mockPrepareAvatar = jest.fn();

jest.mock('../../share/prepareExportAgentAvatar', () => ({
  prepareExportAgentAvatar: (...args: unknown[]) => mockPrepareAvatar(...args),
}));

function createSession(snapshot: { title?: string; assistantName?: string; messages: [] }) {
  return {
    ref: { source: { kind: 'desktop', connectionId: 'conn-1' }, sessionId: 'sess-1' },
    history: {
      prepareSelection: jest.fn(async () => snapshot),
      openLatest: jest.fn(),
    },
  } as unknown as RemoteConversationSession;
}

beforeEach(() => {
  mockPrepareAvatar.mockReset().mockResolvedValue({ kind: 'image', base64: 'QUFBQQ==' });
});

test('attaches remote assistant name and resolves remote avatar via catalog cache or read', async () => {
  const session = createSession({ title: 'Remote chat', messages: [] });
  const digest = 'a'.repeat(64);
  const peekAgentAvatarUri = jest.fn(() => undefined);
  const readAgentAvatar = jest.fn(async () => 'file:///cache/avatar.webp');
  const target = remoteChatShareTarget(session, {
    catalog: { peekAgentAvatarUri, readAgentAvatar },
    assistant: {
      name: 'Desktop Bot',
      emoji: '🤖',
      remoteAvatar: { mediaType: 'image/webp', lightDigest: digest },
    },
  });
  const signal = new AbortController().signal;
  const result = await target.prepareSelection(['m1'], signal);
  expect(peekAgentAvatarUri).toHaveBeenCalledWith(digest);
  expect(readAgentAvatar).toHaveBeenCalledWith(digest, signal);
  expect(mockPrepareAvatar).toHaveBeenCalledWith(
    { emoji: '🤖', avatarUri: 'file:///cache/avatar.webp' },
    signal,
  );
  expect(result).toEqual({
    title: 'Remote chat',
    assistantName: 'Desktop Bot',
    assistantAvatar: { kind: 'image', base64: 'QUFBQQ==' },
    messages: [],
  });
});

test('prefers an already-resolved themed avatar URI without re-reading the catalog', async () => {
  const session = createSession({ title: 'Remote chat', messages: [] });
  const peekAgentAvatarUri = jest.fn();
  const readAgentAvatar = jest.fn();
  const target = remoteChatShareTarget(session, {
    catalog: { peekAgentAvatarUri, readAgentAvatar },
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
  expect(peekAgentAvatarUri).not.toHaveBeenCalled();
  expect(readAgentAvatar).not.toHaveBeenCalled();
  expect(mockPrepareAvatar).toHaveBeenCalledWith(
    { emoji: '🤖', avatarUri: 'file:///cache/dark-avatar.webp' },
    signal,
  );
});

test('falls back to emoji when remote avatar fetch fails', async () => {
  mockPrepareAvatar.mockResolvedValueOnce({ kind: 'emoji', value: '🤖' });
  const session = createSession({ title: 'Remote chat', messages: [] });
  const target = remoteChatShareTarget(session, {
    catalog: {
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
