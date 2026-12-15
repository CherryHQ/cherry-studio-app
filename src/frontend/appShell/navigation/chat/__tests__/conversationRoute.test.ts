import { getLocalDraftNavigationEpoch } from '../chatRoute';
import { conversationHref, createNewConversationHref } from '../conversationRoute';
import { getRemoteDraftNavigationEpoch } from '../remoteChatRoute';

describe('conversationRoute', () => {
  test('encodes local and desktop conversation references', () => {
    expect(conversationHref({ source: { kind: 'local' }, sessionId: 'session-1' })).toEqual({
      pathname: '/',
      params: {
        agentId: undefined,
        composerHandoff: undefined,
        draftId: undefined,
        messageId: undefined,
        messageRequestId: undefined,
        selectionHandoff: undefined,
        sessionId: 'session-1',
        sshDraftId: undefined,
        workspaceDraftId: undefined,
      },
    });

    expect(
      conversationHref({
        source: { kind: 'desktop', connectionId: 'pc-1' },
        sessionId: 'remote-session-1',
      }),
    ).toEqual({
      pathname: '/remote',
      params: {
        connectionId: 'pc-1',
        sessionId: 'remote-session-1',
      },
    });

    expect(
      conversationHref({
        source: { kind: 'team', bindingId: 'binding-1' },
        sessionId: 'team-session-1',
      }),
    ).toEqual({
      pathname: '/team',
      params: {
        bindingId: 'binding-1',
        sessionId: 'team-session-1',
      },
    });
  });

  test('builds a local draft route with a distinct draftId and advances local epoch only', () => {
    const localEpochBefore = getLocalDraftNavigationEpoch();
    const remoteEpochBefore = getRemoteDraftNavigationEpoch();
    const first = createNewConversationHref({
      source: { kind: 'local' },
      agentId: 'agent-1',
    });
    const localEpochAfterFirst = getLocalDraftNavigationEpoch();
    const second = createNewConversationHref({
      source: { kind: 'local' },
      agentId: 'agent-1',
    });
    const localEpochAfterSecond = getLocalDraftNavigationEpoch();

    expect(first).toEqual({
      pathname: '/',
      params: {
        agentId: 'agent-1',
        composerHandoff: undefined,
        draftId: expect.any(String),
        messageId: undefined,
        messageRequestId: undefined,
        selectionHandoff: undefined,
        sessionId: undefined,
        sshDraftId: undefined,
        workspaceDraftId: undefined,
      },
    });
    if (first.pathname !== '/' || second.pathname !== '/') {
      throw new Error('Expected local chat route');
    }
    expect(first.params.draftId).not.toBe(second.params.draftId);
    expect(localEpochAfterFirst).toBe(localEpochBefore + 1);
    expect(localEpochAfterSecond).toBe(localEpochBefore + 2);
    expect(getRemoteDraftNavigationEpoch()).toBe(remoteEpochBefore);
  });

  test('builds a desktop draft route with a fresh draftId, clears sessionId, and advances remote epoch only', () => {
    const localEpochBefore = getLocalDraftNavigationEpoch();
    const epochBefore = getRemoteDraftNavigationEpoch();
    const first = createNewConversationHref({
      source: { kind: 'desktop', connectionId: 'pc-1' },
      agentId: 'remote-agent-1',
    });
    const epochAfterFirst = getRemoteDraftNavigationEpoch();
    const second = createNewConversationHref({
      source: { kind: 'desktop', connectionId: 'pc-1' },
      agentId: 'remote-agent-1',
    });
    const epochAfterSecond = getRemoteDraftNavigationEpoch();

    expect(first).toEqual({
      pathname: '/remote',
      params: {
        agentId: 'remote-agent-1',
        connectionId: 'pc-1',
        draftId: expect.any(String),
        sessionId: undefined,
      },
    });
    if (first.pathname !== '/remote' || second.pathname !== '/remote') {
      throw new Error('Expected remote chat route');
    }
    expect(first.params.draftId).not.toBe(second.params.draftId);
    expect(epochAfterFirst).toBe(epochBefore + 1);
    expect(epochAfterSecond).toBe(epochBefore + 2);
    expect(getLocalDraftNavigationEpoch()).toBe(localEpochBefore);
  });

  test('builds a team draft route without advancing local or remote draft epochs', () => {
    const localEpochBefore = getLocalDraftNavigationEpoch();
    const remoteEpochBefore = getRemoteDraftNavigationEpoch();

    expect(
      createNewConversationHref({
        source: { kind: 'team', bindingId: 'binding-1' },
        agentId: 'team-agent-1',
      }),
    ).toEqual({
      pathname: '/team',
      params: {
        bindingId: 'binding-1',
        agentId: 'team-agent-1',
        sessionId: undefined,
      },
    });
    expect(getLocalDraftNavigationEpoch()).toBe(localEpochBefore);
    expect(getRemoteDraftNavigationEpoch()).toBe(remoteEpochBefore);
  });
});
