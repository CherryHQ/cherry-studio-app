import { getChatComposerHandoff } from '../chatComposerHandoff';
import { conversationHref, createNewConversationHref } from '../conversationRoute';

describe('conversationRoute', () => {
  test('encodes local and desktop conversation references', () => {
    expect(conversationHref({ source: { kind: 'local' }, sessionId: 'session-1' })).toEqual({
      pathname: '/',
      params: {
        agentId: undefined,
        composerHandoff: undefined,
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
  });

  test('builds a local draft route with a fresh blank composer handoff', () => {
    const first = createNewConversationHref({
      source: { kind: 'local' },
      agentId: 'agent-1',
    });
    const second = createNewConversationHref({
      source: { kind: 'local' },
      agentId: 'agent-1',
    });

    expect(first).toEqual({
      pathname: '/',
      params: {
        agentId: 'agent-1',
        composerHandoff: expect.any(String),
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
    const firstToken = first.params.composerHandoff as string;
    const secondToken = second.params.composerHandoff as string;
    expect(firstToken).not.toBe(secondToken);
    expect(getChatComposerHandoff(secondToken)).toEqual({
      attachments: [],
      draft: '',
    });
  });

  test('builds a desktop draft route with a fresh draftId and clears sessionId', () => {
    const first = createNewConversationHref({
      source: { kind: 'desktop', connectionId: 'pc-1' },
      agentId: 'remote-agent-1',
    });
    const second = createNewConversationHref({
      source: { kind: 'desktop', connectionId: 'pc-1' },
      agentId: 'remote-agent-1',
    });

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
  });
});
