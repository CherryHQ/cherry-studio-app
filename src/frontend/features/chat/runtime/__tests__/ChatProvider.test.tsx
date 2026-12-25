import { type InfiniteData, QueryClient, useQueryClient } from '@tanstack/react-query';
import { Component, type ReactNode, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type FocusSource,
  invalidateLocalDraftHandoffs,
} from '@/frontend/appShell/navigation/chat';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import { queryKeys } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { AgentProtocolError, type AgentMessageView } from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type {
  AgentSessionMessagePage,
  ListAgentSessionMessagesQueryParams,
} from '@/shared/data/api/schemas/agentSessionMessages';
import type { SshTarget } from '@/shared/data/types/ssh';

import type { AgentSessionChatState } from '../AgentSessionChatClient';
import {
  ChatProvider,
  useAgentChatControls,
  useAgentChatDraftHandoff,
  useAgentChatImageResult,
} from '../ChatProvider';
import { localImageResult } from '../localImageResult';

const mockCancelTurn = jest.fn(async () => undefined);
const mockDispose = jest.fn();
const mockInvalidateQueries = jest.fn();
const mockSetQueryData = jest.fn();
const mockPauseObservedSessions = jest.fn();
const mockResumeObservedSessions = jest.fn();
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockStartSession = jest.fn();
const mockCreateVoiceSession = jest.fn();
const mockApi = { get: jest.fn() };
const mockSubmitMessage = jest.fn();
const mockSsh = {
  getTarget: jest.fn<Pick<SshTarget, 'defaultAgentId'> | null, [string]>(),
  prepareDefaultDraftTarget: jest.fn<Promise<void>, [string, string, AbortSignal]>(),
  attachDraftTarget: jest.fn<Promise<void>, [string, string]>(),
  releaseDraftTarget: jest.fn<Promise<void>, [string]>(),
  selectTarget: jest.fn<Promise<void>, [string, null]>(),
};
const mockChatState: AgentSessionChatState = {
  status: 'ready',
  sessionId: 'session-1',
  activeTurn: null,
  queuedInputs: [],
  liveMessages: [],
  pendingApprovals: [],
  pendingQuestion: null,
};
let mockHostAccepting = true;
const mockHostListeners = new Set<() => void>();
const mockSubscribeHostAccepting = (listener: () => void) => {
  mockHostListeners.add(listener);
  return () => mockHostListeners.delete(listener);
};
const mockChatListeners = new Set<() => void>();
const mockSubscribe = jest.fn((_sessionId: string, listener: () => void) => {
  mockChatListeners.add(listener);
  return () => {
    mockChatListeners.delete(listener);
  };
});

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual<typeof import('@tanstack/react-query')>('@tanstack/react-query'),
  useQueryClient: jest.fn(() => ({
    invalidateQueries: mockInvalidateQueries,
    setQueryData: mockSetQueryData,
  })),
}));

jest.mock('expo-router', () => ({
  usePathname: () => '/',
  useRouter: () => ({ replace: mockReplace, setParams: mockSetParams }),
}));

jest.mock('@/frontend/data', () => ({
  queryKeys: {
    agentSessions: {
      all: () => ['agent-sessions'],
      detail: (sessionId: string) => ['agent-sessions', sessionId],
      messages: (sessionId: string) => ['agent-sessions', sessionId, 'messages'],
    },
  },
  useApiClient: () => mockApi,
  useBackendModule: (key: string) =>
    key === 'agent' ? { createSession: mockCreateVoiceSession } : mockSsh,
}));

jest.mock('@/frontend/components/Message', () => ({
  ToolInputPreviewProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../AgentSessionChatClient', () => ({
  // The busy predicate is the client's own rule, not a test double.
  isAgentSessionBusy: jest.requireActual<typeof import('../AgentSessionChatClient')>(
    '../AgentSessionChatClient',
  ).isAgentSessionBusy,
  isAgentSessionExecuting: jest.requireActual<typeof import('../AgentSessionChatClient')>(
    '../AgentSessionChatClient',
  ).isAgentSessionExecuting,
  AgentSessionChatClient: jest.fn().mockImplementation(() => ({
    cancelTurn: mockCancelTurn,
    dispose: mockDispose,
    pauseObservedSessions: mockPauseObservedSessions,
    resumeObservedSessions: mockResumeObservedSessions,
    startSession: mockStartSession,
    submitMessage: mockSubmitMessage,
    getState: () => mockChatState,
    isHostAccepting: () => mockHostAccepting,
    subscribeHostAccepting: mockSubscribeHostAccepting,
    subscribe: mockSubscribe,
    toolInputPreviews: {},
  })),
}));

type AgentChatControls = ReturnType<typeof useAgentChatControls>;

let chatControls: AgentChatControls | undefined;
let draftHandoff: ReturnType<typeof useAgentChatDraftHandoff>;
let imageResult: import('@/frontend/appShell/conversation').ConversationImageResult | undefined;

type HarnessProps = {
  defaultWorkspaceFolderId?: string | null;
  workspaceFolderId?: string | null;
  sessionId?: string;
  composerKey?: number;
  initialDraft?: string;
  isFocused?: boolean;
  focusSource?: FocusSource;
  sshDraftId?: string;
  persistedImage?: AgentMessageView;
  routeKey?: string;
  shouldThrowAfterProbe?: boolean;
};

class RenderErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  override state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  override render() {
    return this.state.hasError ? null : this.props.children;
  }
}

function ThrowOnRender(): null {
  throw new Error('Aborted render');
}

function Probe({
  sessionId,
  composerKey = 0,
  focusSource,
  initialDraft,
  isFocused,
  persistedImage,
  sshDraftId,
  defaultWorkspaceFolderId,
  workspaceFolderId,
}: HarnessProps) {
  const controls = useAgentChatControls({
    agentId: 'agent-1',
    defaultWorkspaceFolderId,
    workspaceFolderId,
    sessionId,
    composerKey,
    focusSource,
    initialDraft,
    isFocused,
    sshDraftId,
  });
  const handoff = useAgentChatDraftHandoff(sessionId);
  const latestImage = useAgentChatImageResult(
    sessionId,
    persistedImage ? localImageResult(persistedImage) : undefined,
  );
  useEffect(() => {
    imageResult = latestImage;
  }, [latestImage]);

  useEffect(() => {
    captureChatControls(controls);
  }, [controls]);
  useEffect(() => {
    captureDraftHandoff(handoff);
  }, [handoff]);

  return null;
}

function Harness({
  sessionId,
  composerKey,
  focusSource,
  initialDraft,
  isFocused,
  sshDraftId,
  persistedImage,
  routeKey,
  shouldThrowAfterProbe,
  defaultWorkspaceFolderId,
  workspaceFolderId,
}: HarnessProps) {
  return (
    <ChatProvider>
      <RenderErrorBoundary key={shouldThrowAfterProbe ? 'throwing' : 'ok'}>
        <Probe
          key={routeKey}
          defaultWorkspaceFolderId={defaultWorkspaceFolderId}
          workspaceFolderId={workspaceFolderId}
          sessionId={sessionId}
          composerKey={composerKey}
          focusSource={focusSource}
          initialDraft={initialDraft}
          isFocused={isFocused}
          sshDraftId={sshDraftId}
          persistedImage={persistedImage}
        />
        {shouldThrowAfterProbe ? <ThrowOnRender /> : null}
      </RenderErrorBoundary>
    </ChatProvider>
  );
}

describe('ChatProvider Draft handoff', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    cacheService.setPersist('chat.interrupted_session_id', null);
    mockApi.get.mockReset();
    chatControls = undefined;
    draftHandoff = undefined;
    imageResult = undefined;
    mockChatListeners.clear();
    mockHostListeners.clear();
    mockHostAccepting = true;
    mockChatState.status = 'ready';
    mockChatState.liveMessages = [];
    mockChatState.activeTurn = null;
    mockChatState.queuedInputs = [];
    mockChatState.isSubmitting = false;
    mockChatState.snapshot = undefined;
    mockStartSession.mockImplementation(async (input) => ({ id: input.sessionId }));
    mockSubmitMessage.mockResolvedValue({});
    mockSsh.getTarget.mockReturnValue(null);
    mockSsh.prepareDefaultDraftTarget.mockResolvedValue(undefined);
    mockSsh.attachDraftTarget.mockResolvedValue(undefined);
    mockSsh.releaseDraftTarget.mockResolvedValue(undefined);
    mockSsh.selectTarget.mockResolvedValue(undefined);
  });

  it('creates one empty Agent session for the call and hands off the existing composer draft', async () => {
    const receipt = deferred<void>();
    mockCreateVoiceSession.mockReturnValueOnce(receipt.promise);
    await act(async () => {
      renderer = create(<Harness initialDraft="Unsent draft" />);
    });
    let opening!: Promise<string | undefined>;
    await act(async () => {
      opening = currentControls().ensureRealtimeSession('provider::draft-model');
      expect(currentControls().ensureRealtimeSession('provider::draft-model')).toBe(opening);
    });
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockStartSession).not.toHaveBeenCalled();
    expect(mockCreateVoiceSession).toHaveBeenCalledTimes(1);
    const { sessionId } = mockCreateVoiceSession.mock.calls[0]![0];
    expect(mockCreateVoiceSession).toHaveBeenCalledWith({
      agentId: 'agent-1',
      sessionId,
      sessionModelId: 'provider::draft-model',
    });
    await act(async () => {
      receipt.resolve();
      await expect(opening).resolves.toBe(sessionId);
    });
    expect(mockSetParams).toHaveBeenCalledWith(expect.objectContaining({ sessionId }));
    await act(async () => {
      renderer?.update(<Harness sessionId={sessionId} />);
    });
    expect(currentControls().composer.draft.text.get()).toBe('Unsent draft');
    await expect(currentControls().ensureRealtimeSession()).resolves.toBe(sessionId);
    expect(mockCreateVoiceSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      workspaceFolderId: 'picked',
      defaultWorkspaceFolderId: null,
      expected: 'picked',
      looksUp: false,
    },
    {
      workspaceFolderId: null,
      defaultWorkspaceFolderId: null,
      expected: undefined,
      looksUp: false,
    },
    {
      workspaceFolderId: null,
      defaultWorkspaceFolderId: 'configured',
      expected: 'configured',
      looksUp: true,
    },
    {
      workspaceFolderId: 'purged',
      defaultWorkspaceFolderId: 'purged',
      expected: undefined,
      looksUp: true,
    },
  ])(
    'binds the first message workspace for $defaultWorkspaceFolderId / $workspaceFolderId',
    async ({ expected, looksUp, ...preferences }) => {
      mockApi.get.mockResolvedValueOnce(expected ? { id: expected, deletedAt: null } : null);
      await act(async () => {
        renderer = create(<Harness {...preferences} />);
      });
      await act(() => currentControls().sendMessage({ parts: [{ type: 'text', text: 'Hello' }] }));

      expect(mockApi.get).toHaveBeenCalledTimes(looksUp ? 1 : 0);
      if (looksUp) {
        expect(mockApi.get).toHaveBeenCalledWith(
          `/files/folders/${preferences.defaultWorkspaceFolderId}`,
          { signal: expect.any(AbortSignal) },
        );
      }
      const submission = mockStartSession.mock.calls[0]?.[0];
      expect(submission).toBeDefined();
      if (expected) expect(submission.workspaceFolderId).toBe(expected);
      else expect(submission).not.toHaveProperty('workspaceFolderId');
    },
  );

  it('re-resolves the inherited workspace even while the draft still displays an active folder', async () => {
    mockApi.get.mockResolvedValueOnce({ id: 'configured', deletedAt: null });
    await act(async () => {
      renderer = create(
        <Harness defaultWorkspaceFolderId="configured" workspaceFolderId="configured" />,
      );
    });

    await act(() => currentControls().sendMessage({ parts: [{ type: 'text', text: 'Hello' }] }));

    expect(mockApi.get).toHaveBeenCalledWith('/files/folders/configured', {
      signal: expect.any(AbortSignal),
    });
    expect(mockStartSession).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceFolderId: 'configured' }),
    );
  });

  it('keeps the draft when first-message admission rejects a trashed default', async () => {
    const folderId = 'trashed';
    mockApi.get.mockResolvedValueOnce({ id: folderId, deletedAt: 1 });
    const error = DataApiErrorFactory.notFound('FileFolder', folderId);
    mockStartSession.mockRejectedValueOnce(error);
    await act(async () => {
      renderer = create(<Harness defaultWorkspaceFolderId={folderId} initialDraft="Keep this" />);
    });
    await act(async () => {
      await expect(
        currentControls().sendMessage({ parts: [{ type: 'text', text: 'Keep this' }] }),
      ).rejects.toBe(error);
    });
    expect(mockStartSession).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceFolderId: folderId }),
    );
    expect(currentControls().composer.draft.text.get()).toBe('Keep this');
    expect(currentControls().pendingSend).toBeUndefined();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('cancels a pending default workspace lookup without admitting or losing the draft', async () => {
    const waiting = deferred<{ id: string; deletedAt: null }>();
    mockApi.get.mockReturnValueOnce(waiting.promise);
    await act(async () => {
      renderer = create(<Harness defaultWorkspaceFolderId="waiting" initialDraft="Keep this" />);
    });
    const rejected = jest.fn();
    await act(async () => {
      void currentControls()
        .sendMessage({ parts: [{ type: 'text', text: 'Keep this' }] })
        .catch(rejected);
    });
    await act(() => currentControls().cancel());
    expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));
    expect(mockApi.get.mock.calls.at(-1)?.[1].signal.aborted).toBe(true);
    expect(currentControls().composer.draft.text.get()).toBe('Keep this');
    expect(currentControls().pendingSend).toBeUndefined();
    await act(async () => waiting.resolve({ id: 'waiting', deletedAt: null }));
    expect(mockStartSession).not.toHaveBeenCalled();
  });

  it('aborts the previous draft lookup and still cancels the new draft after the old lookup settles', async () => {
    const first = deferred<{ id: string; deletedAt: null }>();
    const second = deferred<{ id: string; deletedAt: null }>();
    mockApi.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await act(async () => {
      renderer = create(<Harness defaultWorkspaceFolderId="folder-a" initialDraft="Draft A" />);
    });
    const firstRejected = jest.fn();
    const secondRejected = jest.fn();

    act(() => {
      void currentControls()
        .sendMessage({ parts: [{ type: 'text', text: 'Draft A' }] })
        .catch(firstRejected);
    });
    act(() => {
      renderer!.update(
        <Harness composerKey={1} defaultWorkspaceFolderId="folder-b" initialDraft="Draft B" />,
      );
    });
    const firstSignal = mockApi.get.mock.calls[0]?.[1].signal;
    expect(firstSignal.aborted).toBe(true);
    act(() => {
      void currentControls()
        .sendMessage({ parts: [{ type: 'text', text: 'Draft B' }] })
        .catch(secondRejected);
    });

    await act(async () => first.resolve({ id: 'folder-a', deletedAt: null }));
    expect(firstRejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));
    const secondSignal = mockApi.get.mock.calls[1]?.[1].signal;
    expect(secondSignal.aborted).toBe(false);

    await act(() => currentControls().cancel());
    expect(secondSignal.aborted).toBe(true);
    expect(secondRejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));
    expect(currentControls().composer.draft.text.get()).toBe('Draft B');
    await act(async () => second.resolve({ id: 'folder-b', deletedAt: null }));
    expect(mockStartSession).not.toHaveBeenCalled();
    expect(mockCancelTurn).not.toHaveBeenCalled();
  });

  it('shares draft verification with an immediate first send and mounts the target before admission', async () => {
    const checked = deferred<void>();
    const attached = deferred<void>();
    mockSsh.prepareDefaultDraftTarget.mockReturnValueOnce(checked.promise);
    mockSsh.attachDraftTarget.mockReturnValueOnce(attached.promise);
    await act(async () => {
      renderer = create(<Harness initialDraft="Status?" sshDraftId="draft-ssh" />);
    });
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledWith(
      'draft-ssh',
      'agent-1',
      expect.any(AbortSignal),
    );
    expect(currentControls().composer.draft.text.get()).toBe('Status?');
    let sending!: Promise<void>;
    await act(async () => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Status?' }] });
    });
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledTimes(1);
    expect(mockSsh.attachDraftTarget).not.toHaveBeenCalled();
    expect(mockStartSession).not.toHaveBeenCalled();

    await act(async () => checked.resolve());
    expect(mockSsh.attachDraftTarget).toHaveBeenCalledWith('draft-ssh', expect.any(String));
    expect(mockStartSession).not.toHaveBeenCalled();
    await act(async () => {
      attached.resolve();
      await sending;
    });
    expect(mockStartSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: mockSsh.attachDraftTarget.mock.calls[0]![1],
        parts: [{ type: 'text', text: 'Status?' }],
      }),
    );
    expect(mockSsh.releaseDraftTarget).toHaveBeenCalledWith('draft-ssh');
  });

  it('rechecks the draft default at first send even when initial verification already settled', async () => {
    await act(async () => {
      renderer = create(<Harness sshDraftId="draft-ssh" />);
    });
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledTimes(1);
    await act(async () => {
      await currentControls().sendMessage({ parts: [{ type: 'text', text: 'Status?' }] });
    });
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledTimes(2);
    expect(mockStartSession).toHaveBeenCalledTimes(1);
  });

  it('prepares the default at first send when eager preparation has not started', async () => {
    await act(async () => {
      renderer = create(<Harness isFocused={false} sshDraftId="draft-ssh" />);
    });
    expect(mockSsh.prepareDefaultDraftTarget).not.toHaveBeenCalled();
    await act(async () => {
      await currentControls().sendMessage({ parts: [{ type: 'text', text: 'Status?' }] });
    });
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledTimes(1);
    expect(mockSsh.attachDraftTarget).toHaveBeenCalledWith('draft-ssh', expect.any(String));
    expect(mockStartSession).toHaveBeenCalledTimes(1);
  });

  it('prepares draft SSH on focus and prevents navigation after blur', async () => {
    const focusSource = createComposerValue(false);
    const admission = deferred<void>();
    mockStartSession.mockImplementationOnce(async (input) => {
      await admission.promise;
      return { id: input.sessionId };
    });
    await act(async () => {
      renderer = create(<Harness focusSource={focusSource} sshDraftId="draft-ssh" />);
    });
    expect(mockSsh.prepareDefaultDraftTarget).not.toHaveBeenCalled();
    const controls = currentControls();

    await act(async () => focusSource.set(true));
    expect(mockSsh.prepareDefaultDraftTarget).toHaveBeenCalledWith(
      'draft-ssh',
      'agent-1',
      expect.any(AbortSignal),
    );
    expect(currentControls()).toBe(controls);

    let sending!: Promise<void>;
    await act(async () => {
      sending = controls.sendMessage({ parts: [{ type: 'text', text: 'Status?' }] });
    });
    expect(mockStartSession).toHaveBeenCalledTimes(1);
    act(() => focusSource.set(false));
    await act(async () => {
      admission.resolve();
      await sending;
    });
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each(['preparation', 'attachment'] as const)(
    'stops during draft SSH %s and preserves the draft',
    async (phase) => {
      const waiting = deferred<void>();
      const operation =
        phase === 'preparation' ? mockSsh.prepareDefaultDraftTarget : mockSsh.attachDraftTarget;
      operation.mockReturnValueOnce(waiting.promise);
      await act(async () => {
        renderer = create(<Harness initialDraft="Status?" sshDraftId="draft-ssh" />);
      });
      const rejected = jest.fn();
      await act(async () => {
        void currentControls()
          .sendMessage({ parts: [{ type: 'text', text: 'Status?' }] })
          .catch(rejected);
      });
      expect(operation).toHaveBeenCalled();
      expect(currentControls().isBusy).toBe(true);

      await act(() => currentControls().cancel());

      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));
      expect(currentControls().composer.draft.text.get()).toBe('Status?');
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().isBusy).toBe(false);
      expect(mockCancelTurn).not.toHaveBeenCalled();
      expect(mockSsh.releaseDraftTarget).not.toHaveBeenCalled();
      if (phase === 'attachment') {
        expect(mockSsh.selectTarget).toHaveBeenCalledWith(
          mockSsh.attachDraftTarget.mock.calls[0]![1],
          null,
        );
      } else {
        expect(mockSsh.selectTarget).not.toHaveBeenCalled();
      }

      await act(async () => waiting.resolve());
      expect(mockSsh.attachDraftTarget).toHaveBeenCalledTimes(phase === 'attachment' ? 1 : 0);
      expect(mockStartSession).not.toHaveBeenCalled();
      expect(mockSubmitMessage).not.toHaveBeenCalled();
    },
  );

  const sendsWithoutDefaultSsh = [
    ['image generation', { imageGeneration: { mode: 'generate', paramValues: {} } }],
    ['parallel model replies', { additionalModelIds: ['p::second'] }],
  ] as const;

  it.each(sendsWithoutDefaultSsh)(
    'sends %s without preparing or attaching the default SSH target',
    async (_, input) => {
      mockSsh.prepareDefaultDraftTarget.mockRejectedValue(new Error('SSH host unreachable'));
      const admissionError = new Error('Session admission failed');
      mockStartSession.mockRejectedValueOnce(admissionError);
      await act(async () => {
        renderer = create(<Harness isFocused={false} sshDraftId="draft-ssh" />);
      });
      const message = { ...input, parts: [{ type: 'text' as const, text: 'Hello' }] };
      await act(async () => {
        await expect(currentControls().sendMessage(message)).rejects.toBe(admissionError);
        await currentControls().sendMessage(message);
      });
      expect(mockStartSession).toHaveBeenCalledTimes(2);
      expect(mockSsh.prepareDefaultDraftTarget).not.toHaveBeenCalled();
      expect(mockSsh.attachDraftTarget).not.toHaveBeenCalled();
      expect(mockSsh.selectTarget).not.toHaveBeenCalled();
    },
  );

  it.each(sendsWithoutDefaultSsh)(
    'retains a manual SSH draft after failed %s admission and releases it after retry succeeds',
    async (_, input) => {
      mockSsh.getTarget.mockReturnValue({});
      const admissionError = new Error('Session admission failed');
      mockStartSession.mockRejectedValueOnce(admissionError);
      await act(async () => {
        renderer = create(<Harness isFocused={false} sshDraftId="draft-ssh" />);
      });
      const message = { ...input, parts: [{ type: 'text' as const, text: 'Hello' }] };
      await act(async () => {
        await expect(currentControls().sendMessage(message)).rejects.toBe(admissionError);
      });
      const failedSessionId = mockStartSession.mock.calls[0]![0].sessionId;
      expect(mockSsh.getTarget).toHaveBeenCalledWith('draft:draft-ssh');
      expect(mockSsh.attachDraftTarget).toHaveBeenCalledWith('draft-ssh', failedSessionId);
      expect(mockSsh.selectTarget).toHaveBeenCalledWith(failedSessionId, null);
      expect(mockSsh.releaseDraftTarget).not.toHaveBeenCalled();

      const attachment = deferred<void>();
      const admission = deferred<void>();
      mockSsh.attachDraftTarget.mockReturnValueOnce(attachment.promise);
      mockStartSession.mockImplementationOnce(async ({ sessionId }) => {
        await admission.promise;
        return { id: sessionId };
      });
      let sending!: Promise<void>;
      await act(async () => {
        sending = currentControls().sendMessage(message);
      });
      expect(mockSsh.attachDraftTarget).toHaveBeenCalledTimes(2);
      expect(mockStartSession).toHaveBeenCalledTimes(1);
      await act(async () => attachment.resolve());
      expect(mockStartSession).toHaveBeenCalledTimes(2);
      expect(mockSsh.releaseDraftTarget).not.toHaveBeenCalled();
      await act(async () => {
        admission.resolve();
        await sending;
      });
      expect(mockSsh.releaseDraftTarget).toHaveBeenCalledTimes(1);
      expect(mockSsh.releaseDraftTarget).toHaveBeenCalledWith('draft-ssh');
      expect(mockSsh.prepareDefaultDraftTarget).not.toHaveBeenCalled();
    },
  );

  it.each(sendsWithoutDefaultSsh)(
    'leaves a prepared default SSH target off %s sends',
    async (_, input) => {
      mockSsh.getTarget.mockReturnValue({ defaultAgentId: 'agent-1' });
      await act(async () => {
        renderer = create(<Harness isFocused={false} sshDraftId="draft-ssh" />);
      });
      await act(async () => {
        await currentControls().sendMessage({ ...input, parts: [{ type: 'text', text: 'Hello' }] });
      });
      expect(mockStartSession).toHaveBeenCalledTimes(1);
      expect(mockSsh.prepareDefaultDraftTarget).not.toHaveBeenCalled();
      expect(mockSsh.attachDraftTarget).not.toHaveBeenCalled();
    },
  );

  it('enables send when the host finishes recovery', () => {
    mockHostAccepting = false;
    act(() => {
      renderer = create(<Harness initialDraft="Hello" />);
    });
    expect(currentControls().canSend).toBe(false);

    act(() => {
      mockHostAccepting = true;
      for (const listener of mockHostListeners) listener();
    });
    expect(currentControls().canSend).toBeUndefined();
  });

  it('preserves the draft when a send races a host readiness change', async () => {
    act(() => {
      renderer = create(<Harness initialDraft="Hello" />);
    });
    const { sendMessage } = currentControls();
    mockHostAccepting = false;

    await expect(sendMessage({ parts: [{ type: 'text', text: 'Hello' }] })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(mockStartSession).not.toHaveBeenCalled();
    expect(currentControls().pendingSend).toBeUndefined();
  });

  it('keeps a queued-only composer sendable without showing an active-generation stop state', () => {
    mockChatState.queuedInputs = [
      { turnId: 'waiting', assistantMessageId: 'answer', userMessage: {} as AgentMessageView },
    ];
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('keeps retry preparation busy and stoppable before an execution is reserved', async () => {
    mockChatState.isSubmitting = true;
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBe(false);
    await act(async () => {
      await currentControls().cancel();
    });
    expect(mockCancelTurn).toHaveBeenCalledWith('session-1');
    act(() => {
      mockChatState.isSubmitting = false;
      for (const listener of mockChatListeners) listener();
    });
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
  });

  it('allows a drafted follow-up while retaining the active stop control', () => {
    mockChatState.activeTurn = {
      id: 'active-turn',
      sessionId: 'session-1',
      assistantMessageId: 'active-answer',
      status: 'running',
      startedAt: '2026-08-25T00:00:00.000Z',
      endedAt: null,
      error: null,
    };
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBeUndefined();
    act(() => {
      void currentControls().cancel();
    });
    expect(mockCancelTurn).toHaveBeenCalledWith('session-1', 'active-answer');
  });

  it('follows the selected answer instead of another model still running in the background', async () => {
    const selected: AgentMessageView = {
      ...imageMessage('selected'),
      parentId: 'question',
      status: 'streaming',
    };
    const background: AgentMessageView = { ...selected, id: 'background', turnId: 'other-turn' };
    mockChatState.liveMessages = [selected, background];
    mockChatState.activeTurn = {
      id: background.turnId!,
      sessionId: 'session-1',
      assistantMessageId: background.id,
      status: 'running',
      startedAt: selected.createdAt,
      endedAt: null,
      error: null,
    };
    mockChatState.snapshot = {
      agent: { id: 'agent-1', name: 'Agent' },
      capabilities: { approvals: true, attachments: true, reasoning: true, tools: true },
      session: {
        id: 'session-1',
        agentId: 'agent-1',
        name: '',
        isNameManuallyEdited: false,
        activeNodeId: selected.id,
        forkBoundaryMessageId: null,
        forkedFromSessionId: null,
        createdAt: selected.createdAt,
        updatedAt: selected.updatedAt,
      },
      activeTurn: mockChatState.activeTurn,
      activeUserMessage: null,
      streamingMessage: background,
      queuedInputs: [],
      pendingApprovals: [],
      pendingQuestion: null,
      hasHistoryBeforeActiveTurn: false,
    };
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(true);
    const cancel = currentControls().cancel;
    await act(async () => {
      await cancel();
    });
    expect(mockCancelTurn).toHaveBeenLastCalledWith('session-1', 'selected');

    mockChatState.liveMessages = [{ ...selected, status: 'success' }, background];
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBe(false);
    // The most recent turn event may describe A completing while B still runs.
    mockChatState.activeTurn = { ...mockChatState.activeTurn!, status: 'completed' };
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().canSend).toBe(false);
    mockCancelTurn.mockClear();
    await act(async () => {
      await cancel();
    });
    expect(mockCancelTurn).not.toHaveBeenCalled();

    mockChatState.snapshot = {
      ...mockChatState.snapshot,
      session: { ...mockChatState.snapshot.session, activeNodeId: background.id },
    };
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(true);
    await act(async () => {
      await cancel();
    });
    expect(mockCancelTurn).toHaveBeenLastCalledWith('session-1', 'background');

    mockChatState.liveMessages = mockChatState.liveMessages.map((message) => ({
      ...message,
      status: 'success',
    }));
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
    mockChatState.liveMessages = [{ ...selected, status: 'success' }, background];

    const queuedUser = {
      ...selected,
      id: 'queued-user',
      role: 'user' as const,
      parentId: background.id,
    };
    mockChatState.queuedInputs = [
      { turnId: 'queued-turn', assistantMessageId: 'queued-answer', userMessage: queuedUser },
    ];
    mockChatState.snapshot = {
      ...mockChatState.snapshot,
      session: { ...mockChatState.snapshot.session, activeNodeId: 'queued-answer' },
    };
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(true);
    await act(async () => {
      await cancel();
    });
    expect(mockCancelTurn).toHaveBeenLastCalledWith('session-1', 'background');

    mockChatState.snapshot = {
      ...mockChatState.snapshot,
      session: { ...mockChatState.snapshot.session, activeNodeId: 'historical-answer' },
    };
    act(() => {
      renderer!.update(<Harness sessionId="session-1" />);
    });
    expect(currentControls().isBusy).toBe(false);
  });

  it('publishes the admitted Draft to the destination Session for one render', async () => {
    mockSetParams.mockImplementationOnce(({ sessionId }) => {
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBe(sessionId);
    });
    act(() => {
      renderer = create(<Harness />);
    });

    await act(async () => {
      await currentControls().sendMessage({
        parts: [{ text: 'Hello', type: 'text' }],
        modelId: 'provider::reply',
        sessionModelId: 'provider::selected',
      });
    });

    const { sessionId } = mockStartSession.mock.calls[0][0];
    expect(mockStartSession.mock.calls[0][0]).toMatchObject({
      modelId: 'provider::reply',
      sessionModelId: 'provider::selected',
    });
    expect(mockSetParams).toHaveBeenCalledWith({ agentId: undefined, sessionId });
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe(sessionId);
    const pending = currentControls().pendingSend;

    act(() => {
      renderer?.update(<Harness sessionId={sessionId} />);
    });

    expect(draftHandoff).toEqual({ agentId: 'agent-1', sessionId });
    expect(currentControls().pendingSend).toBe(pending);

    act(() => {
      renderer?.update(<Harness sessionId="session-2" />);
    });

    expect(draftHandoff).toBeUndefined();

    act(() => {
      renderer?.update(<Harness sessionId={sessionId} />);
    });

    expect(draftHandoff).toBeUndefined();
  });

  it.each([undefined, 'session-1'])(
    'retains optimistic row IDs after %s admission until the transcript displays them',
    async (sessionId) => {
      const admission = deferred<void>();
      mockStartSession.mockImplementation(async (input) => {
        await admission.promise;
        return { id: input.sessionId };
      });
      mockSubmitMessage.mockImplementation(() => admission.promise);
      act(() => {
        renderer = create(<Harness sessionId={sessionId} />);
      });
      let sending!: Promise<void>;
      act(() => {
        sending = currentControls().sendMessage({
          parts: [
            { type: 'text', text: 'Hello' },
            {
              type: 'file',
              fileEntryId: 'file-1',
              mediaType: 'application/pdf',
              filename: 'notes.pdf',
            },
          ],
        });
      });
      const pending = currentControls().pendingSend!;
      const request = (sessionId ? mockSubmitMessage : mockStartSession).mock.calls[0][0];
      expect(currentControls().isBusy).toBe(true);
      expect(currentControls().canSend).toBe(false);
      expect(pending.sessionId).toBe(request.sessionId);
      expect(pending.messages.map((message) => message.id)).toEqual([
        request.userMessageId,
        request.assistantMessageId,
      ]);
      expect(pending.messages[0].data.parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'text', text: 'Hello' }),
          expect.objectContaining({
            type: 'file',
            filename: 'notes.pdf',
            mediaType: 'application/pdf',
          }),
        ]),
      );
      await act(async () => {
        admission.resolve();
        await sending;
      });
      expect(currentControls().pendingSend).toBe(pending);
      expect(currentControls().isBusy).toBe(false);
      act(() => currentControls().completePendingSend(request.userMessageId));
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().enteringUserMessageId).toBe(request.userMessageId);
    },
  );

  it('restores unsent text and managed files after visiting other conversations without sending', () => {
    const open = (sessionId: string, composerKey: number) => {
      const tree = (
        <Harness routeKey={String(composerKey)} sessionId={sessionId} composerKey={composerKey} />
      );
      act(() => {
        if (renderer) renderer.update(tree);
        else renderer = create(tree);
      });
      return currentControls().composer.draft;
    };
    const a = open('A', 0);
    a.setText('Read this file');
    const attachments = [
      {
        id: 'tile',
        kind: 'file' as const,
        status: 'ready' as const,
        fileEntryId: '00000000-0000-7000-8000-000000000017' as const,
        name: 'notes.pdf',
        mediaType: 'application/pdf',
        uri: 'file:///managed/notes.pdf',
      },
    ];
    a.attachments.set(attachments);
    const b = open('B', 1);
    expect(b.text.get()).toBe('');
    expect(b.attachments.get()).toEqual([]);
    b.setText('B only');
    open('C', 2);
    const back = open('A', 3);
    expect(back.text.get()).toBe('Read this file');
    expect(back.attachments.get()).toBe(attachments);
    back.setText('');
    back.attachments.set([]);
    expect(open('B', 4).text.get()).toBe('B only');
    expect(open('A', 5).attachments.get()).toEqual([]);
    expect(currentControls().composer.draft.text.get()).toBe('');
    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });

  it('keeps an existing conversation’s pending message and draft across composer instances', async () => {
    const admission = deferred<void>();
    mockSubmitMessage.mockReturnValueOnce(admission.promise);
    act(() => {
      renderer = create(<Harness sessionId="A" />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Question' }] });
    });
    const pending = currentControls().pendingSend;
    const draft = currentControls().composer.draft;
    act(() => draft.setText('Next question'));
    act(() => renderer!.update(<Harness sessionId="B" composerKey={1} />));
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().composer.draft.text.get()).toBe('');
    act(() => currentControls().composer.draft.setText('B only'));
    act(() => renderer!.update(<Harness sessionId="A" composerKey={2} />));
    expect(currentControls().pendingSend).toBe(pending);
    expect(currentControls().canSend).toBe(false);
    expect(currentControls().composer.draft.text.get()).toBe('Next question');
    await act(async () => {
      admission.resolve();
      await sending;
    });
    act(() => currentControls().completePendingSend(pending!.messages[0].id));
    expect(currentControls().pendingSend).toBeUndefined();
    expect(mockSubmitMessage).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(<Harness sessionId="B" composerKey={3} />));
    expect(currentControls().composer.draft.text.get()).toBe('B only');
  });

  it('leaves a follow-up behind a running answer to the queue instead of the transcript', async () => {
    const admission = deferred<void>();
    mockSubmitMessage.mockImplementation(() => admission.promise);
    mockChatState.activeTurn = {
      id: 'active-turn',
      sessionId: 'session-1',
      assistantMessageId: 'active-answer',
      status: 'running',
      startedAt: '2026-08-25T00:00:00.000Z',
      endedAt: null,
      error: null,
    };
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Follow up' }] });
    });
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBe(false);
    await act(async () => {
      admission.resolve();
      await sending;
    });
    expect(currentControls().pendingSend).toBeUndefined();
  });

  it.each(['before', 'after'] as const)(
    'retires a queued placeholder when the queue arrives %s admission, including after withdrawal',
    async (arrival) => {
      const admission = deferred<void>();
      mockSubmitMessage.mockImplementation(() => admission.promise);
      act(() => {
        renderer = create(<Harness sessionId="session-1" />);
      });
      let sending!: Promise<void>;
      act(() => {
        sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Follow up' }] });
      });
      const pending = currentControls().pendingSend!;
      if (arrival === 'after') {
        await act(async () => {
          admission.resolve();
          await sending;
        });
        expect(currentControls().pendingSend).toBe(pending);
      }

      act(() => {
        mockChatState.queuedInputs = [
          {
            turnId: 'queued-turn',
            assistantMessageId: pending.messages[1].id,
            userMessage: { id: pending.messages[0].id } as AgentMessageView,
          },
        ];
        for (const listener of mockChatListeners) listener();
      });
      expect(currentControls().pendingSend).toBeUndefined();
      if (arrival === 'before') {
        expect(currentControls().isBusy).toBe(true);
        expect(currentControls().canSend).toBe(false);
        await act(async () => {
          admission.resolve();
          await sending;
        });
      }
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().canSend).toBeUndefined();
      expect(currentControls().isBusy).toBe(false);

      // Withdrawal emits no transcript rows; removing the queue must not revive the placeholders.
      act(() => {
        mockChatState.queuedInputs = [];
        for (const listener of mockChatListeners) listener();
      });
      expect(currentControls().pendingSend).toBeUndefined();
    },
  );

  it.each(['user', 'assistant'] as const)(
    'retires the observed pair with %s arriving first before admission finishes',
    async (firstRole) => {
      const admission = deferred<void>();
      mockSubmitMessage.mockImplementation(() => admission.promise);
      act(() => {
        renderer = create(<Harness sessionId="session-1" />);
      });
      let sending!: Promise<void>;
      act(() => {
        sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Follow up' }] });
      });
      const pending = currentControls().pendingSend!;
      const user = {
        ...imageMessage(pending.messages[0].id),
        role: 'user' as const,
        parts: [],
      };
      const assistant = { ...imageMessage(pending.messages[1].id), parentId: user.id };
      act(() => {
        mockChatState.liveMessages = [firstRole === 'user' ? user : assistant];
        for (const listener of mockChatListeners) listener();
      });
      expect(currentControls().pendingSend).toBe(pending);
      act(() => {
        mockChatState.liveMessages = [user, assistant];
        for (const listener of mockChatListeners) listener();
      });
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().isBusy).toBe(true);
      expect(currentControls().canSend).toBe(false);

      // The source can later discard these rows when history takes over or another branch is read.
      act(() => {
        mockChatState.liveMessages = [];
        for (const listener of mockChatListeners) listener();
      });
      expect(currentControls().pendingSend).toBeUndefined();
      await act(async () => {
        admission.resolve();
        await sending;
      });
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().isBusy).toBe(false);
      expect(currentControls().canSend).toBeUndefined();
    },
  );

  it('withdraws placeholders on a branch switch before the source rows arrive', async () => {
    const admission = deferred<void>();
    mockSubmitMessage.mockImplementation(() => admission.promise);
    mockChatState.snapshot = {
      session: { activeNodeId: 'previous-answer' },
    } as AgentSessionChatState['snapshot'];
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Follow up' }] });
    });
    const pending = currentControls().pendingSend!;
    const select = (activeNodeId: string) => {
      mockChatState.snapshot = {
        ...mockChatState.snapshot!,
        session: { ...mockChatState.snapshot!.session, activeNodeId },
      };
      for (const listener of mockChatListeners) listener();
    };
    // Reservation selects our new answer before publishing either row.
    act(() => select(pending.messages[1].id));
    expect(currentControls().pendingSend).toBe(pending);
    act(() => select('other-branch'));
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBe(false);
    await act(async () => {
      admission.resolve();
      await sending;
    });
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
    act(() => select(pending.messages[1].id));
    expect(currentControls().pendingSend).toBeUndefined();
  });

  it('keeps admission busy after the transcript has already displayed the pending pair', async () => {
    const admission = deferred<void>();
    mockSubmitMessage.mockImplementation(() => admission.promise);
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Follow up' }] });
    });
    const userMessageId = currentControls().pendingSend!.messages[0].id;
    act(() => currentControls().completePendingSend(userMessageId));
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBe(false);
    await act(async () => {
      admission.resolve();
      await sending;
    });
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
  });

  it('stops first-message admission after SSH attachment and restores the draft without navigation', async () => {
    const admission = deferred<void>();
    mockStartSession.mockImplementationOnce(() => admission.promise);
    act(() => {
      renderer = create(<Harness sshDraftId="draft-ssh" />);
    });
    let sending!: Promise<void>;
    await act(async () => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Hello' }] });
    });
    expect(mockStartSession).toHaveBeenCalledTimes(1);
    const pendingSessionId = currentControls().pendingSend!.sessionId;
    await act(async () => {
      await currentControls().cancel();
    });
    expect(mockCancelTurn).toHaveBeenCalledWith(pendingSessionId);
    await act(async () => {
      const cancelled = expect(sending).rejects.toMatchObject({ name: 'AbortError' });
      admission.reject(
        new AgentProtocolError({ code: 'CANCELLED', message: 'Stopped', retryable: false }),
      );
      await cancelled;
    });
    expect(currentControls().pendingSend).toBeUndefined();
    expect(currentControls().isBusy).toBe(false);
    expect(currentControls().canSend).toBeUndefined();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  it.each([undefined, 'session-1'])(
    'withdraws a rejected send in %s, keeps its scroll intent stable, and allows the next send',
    async (sessionId) => {
      const admission = deferred<void>();
      (sessionId ? mockSubmitMessage : mockStartSession).mockImplementationOnce(
        () => admission.promise,
      );
      act(() => {
        renderer = create(<Harness sessionId={sessionId} />);
      });
      let sending!: Promise<void>;
      act(() => {
        sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Hello' }] });
      });
      const messageId = currentControls().pendingSend!.messages[0].id;
      await act(async () => {
        const failed = expect(sending).rejects.toThrow('rejected');
        admission.reject(new Error('rejected'));
        await failed;
      });
      expect(currentControls().pendingSend).toBeUndefined();
      expect(currentControls().canSend).toBeUndefined();
      expect(currentControls().enteringUserMessageId).toBe(messageId);
      expect(mockSetParams).not.toHaveBeenCalled();
      await act(async () => {
        await currentControls().sendMessage({ parts: [{ type: 'text', text: 'Retry' }] });
      });
      expect(currentControls().pendingSend!.messages[0].id).not.toBe(messageId);
    },
  );

  it('isolates a later composer from an earlier send even when both target the same Agent', async () => {
    const first = deferred<void>();
    mockStartSession.mockImplementationOnce(async (input) => {
      await first.promise;
      return { id: input.sessionId };
    });
    act(() => {
      renderer = create(<Harness />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ type: 'text', text: 'Old' }] });
    });
    act(() => {
      renderer?.update(<Harness composerKey={1} />);
    });
    expect(currentControls().pendingSend).toBeUndefined();
    await act(async () => {
      await currentControls().sendMessage({ parts: [{ type: 'text', text: 'New' }] });
    });
    const current = currentControls().pendingSend;
    mockSetParams.mockClear();
    await act(async () => {
      first.resolve();
      await sending;
    });
    expect(currentControls().pendingSend).toBe(current);
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  it('keeps the current route when a Draft finishes after its composer unmounts', async () => {
    let accept!: (session: { id: string }) => void;
    mockStartSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    act(() => {
      renderer = create(<Harness />);
    });
    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({ parts: [{ text: 'Hello', type: 'text' }] });
    });
    act(() => {
      renderer?.unmount();
      renderer = undefined;
    });
    await act(async () => {
      accept({ id: 'session-1' });
      await sending;
    });
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockInvalidateQueries).toHaveBeenCalled();
  });

  it('retains a persisted image when the caller reconstructs an equivalent result', () => {
    const persisted = imageMessage('1');
    act(() => {
      renderer = create(<Harness persistedImage={persisted} sessionId="session-1" />);
    });
    const first = imageResult;
    act(() => {
      renderer?.update(<Harness persistedImage={{ ...persisted }} sessionId="session-1" />);
    });
    expect(imageResult).toBe(first);
    expect(first).toEqual(localImageResult(persisted));
  });

  it('retains the latest image across history refreshes and drops it when switching sessions', () => {
    const persisted = imageMessage('1');
    const live = imageMessage('2');
    mockChatState.liveMessages = [live];
    act(() => {
      renderer = create(<Harness persistedImage={persisted} sessionId="session-1" />);
    });
    expect(imageResult).toEqual(localImageResult(live));

    mockChatState.liveMessages = [];
    act(() => {
      renderer?.update(<Harness sessionId="session-1" />);
    });
    expect(imageResult).toEqual(localImageResult(live));
    act(() => {
      renderer?.update(<Harness persistedImage={persisted} sessionId="session-1" />);
    });
    expect(imageResult).toEqual(localImageResult(live));

    act(() => {
      renderer?.update(<Harness persistedImage={persisted} sessionId="session-2" />);
    });
    expect(imageResult).toBeUndefined();
  });

  it('does not retain composer state from an uncommitted aborted render', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      act(() => {
        renderer = create(
          <Harness
            sessionId="session-aborted"
            initialDraft="stale-aborted"
            shouldThrowAfterProbe
          />,
        );
      });
      act(() => {
        renderer!.update(<Harness sessionId="session-aborted" initialDraft="committed-seed" />);
      });
      expect(currentControls().composer.draft.text.get()).toBe('committed-seed');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('marks only the deleted message in history before invalidating the transcript', () => {
    const sessionId = 'session-1';
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const prefix = queryKeys.agentSessions.messages(sessionId);
    const historyKey = [...prefix, { settledOnly: true }];
    type HistoryData = InfiniteData<
      AgentSessionMessagePage,
      ListAgentSessionMessagesQueryParams
    > & {
      deletedIds?: readonly string[];
    };
    queryClient.setQueryData<HistoryData>(historyKey, {
      pages: [{ items: [imageMessage('m-1'), imageMessage('m-2')] }],
      pageParams: [{}],
    });
    const invalidateQueries = queryClient.invalidateQueries.bind(queryClient);
    const invalidate = jest
      .spyOn(queryClient, 'invalidateQueries')
      .mockImplementationOnce((filters) => {
        expect(queryClient.getQueryData<HistoryData>(historyKey)?.deletedIds).toEqual(['m-1']);
        return invalidateQueries(filters);
      });
    jest.mocked(useQueryClient).mockReturnValueOnce(queryClient);
    try {
      act(() => {
        renderer = create(<Harness sessionId={sessionId} />);
      });
      const clientCtor = jest.mocked(
        jest.requireMock<typeof import('../AgentSessionChatClient')>('../AgentSessionChatClient')
          .AgentSessionChatClient,
      );
      const onTranscriptChanged = clientCtor.mock.lastCall?.[1]?.onTranscriptChanged;
      expect(onTranscriptChanged).toBeDefined();
      expect(queryClient.getQueryData<HistoryData>(historyKey)?.deletedIds).toBeUndefined();

      onTranscriptChanged?.(sessionId, {
        type: 'turn.deleted',
        turnId: 'turn-m-1',
        messageIds: ['m-1'],
      });

      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(invalidate).toHaveBeenCalledWith({ queryKey: prefix });
    } finally {
      queryClient.clear();
    }
  });

  it('skips redundant message and resource invalidations when opening an unchanged idle session', () => {
    act(() => {
      renderer = create(<Harness sessionId="session-1" />);
    });
    const clientCtor = jest.mocked(
      jest.requireMock<typeof import('../AgentSessionChatClient')>('../AgentSessionChatClient')
        .AgentSessionChatClient,
    );
    const options = clientCtor.mock.calls.at(-1)?.[1];
    expect(options?.onSnapshotInstalled).toBeDefined();

    const oldUpdatedAt = '2026-08-01T00:00:00.000Z';
    const freshTimestamp = Date.parse('2026-08-02T00:00:00.000Z');
    const idleSnapshot = {
      activeTurn: null,
      queuedInputs: [],
      activeUserMessage: null,
      agent: { id: 'agent-1', name: 'Agent' },
      capabilities: { approvals: true, attachments: false, reasoning: true, tools: true },
      pendingApprovals: [],
      pendingQuestion: null,
      hasHistoryBeforeActiveTurn: null,
      session: {
        agentId: 'agent-1',
        activeNodeId: 'msg-latest',
        createdAt: oldUpdatedAt,
        forkBoundaryMessageId: null,
        forkedFromSessionId: null,
        id: 'session-1',
        name: '',
        isNameManuallyEdited: false,
        updatedAt: oldUpdatedAt,
      },
      streamingMessage: null,
    };

    mockInvalidateQueries.mockClear();
    options!.onSnapshotInstalled!('session-1', idleSnapshot, { isRefresh: false });
    expect(mockInvalidateQueries).toHaveBeenCalledTimes(1);
    const idleCall = mockInvalidateQueries.mock.calls[0]?.[0] as {
      predicate?: (query: {
        queryKey: readonly unknown[];
        state: { data: unknown; dataUpdatedAt: number; fetchStatus: string };
      }) => boolean;
      queryKey: readonly unknown[];
    };
    expect(idleCall.queryKey).toEqual(['agent-sessions', 'session-1', 'messages']);
    expect(idleCall.predicate).toBeDefined();

    // Fresh live-edge page matching activeNodeId and fresh resources query skip invalidation.
    expect(
      idleCall.predicate!({
        queryKey: ['agent-sessions', 'session-1', 'messages', { limit: 12, settledOnly: true }],
        state: {
          data: { pages: [{ items: [{ id: 'msg-latest' }] }] },
          dataUpdatedAt: freshTimestamp,
          fetchStatus: 'idle',
        },
      }),
    ).toBe(false);
    expect(
      idleCall.predicate!({
        queryKey: ['agent-sessions', 'session-1', 'messages', 'resources'],
        state: {
          data: { dispatches: [], files: [] },
          dataUpdatedAt: freshTimestamp,
          fetchStatus: 'idle',
        },
      }),
    ).toBe(false);
    expect(
      idleCall.predicate!({
        queryKey: ['agent-sessions', 'session-1', 'messages', { answers: ['msg-alt'] }],
        state: {
          data: [],
          dataUpdatedAt: freshTimestamp,
          fetchStatus: 'idle',
        },
      }),
    ).toBe(false);

    // Stale cache (fetched before session updatedAt) or mismatched activeNodeId must invalidate.
    expect(
      idleCall.predicate!({
        queryKey: ['agent-sessions', 'session-1', 'messages', { limit: 12, settledOnly: true }],
        state: {
          data: { pages: [{ items: [{ id: 'msg-latest' }] }] },
          dataUpdatedAt: Date.parse(oldUpdatedAt) - 10_000,
          fetchStatus: 'idle',
        },
      }),
    ).toBe(true);
    expect(
      idleCall.predicate!({
        queryKey: ['agent-sessions', 'session-1', 'messages', { limit: 12, settledOnly: true }],
        state: {
          data: { pages: [{ items: [{ id: 'msg-older' }] }] },
          dataUpdatedAt: freshTimestamp,
          fetchStatus: 'idle',
        },
      }),
    ).toBe(true);

    // Explicit refresh after pause/recovery always invalidates unconditionally.
    mockInvalidateQueries.mockClear();
    options!.onSnapshotInstalled!('session-1', idleSnapshot, { isRefresh: true });
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ['agent-sessions', 'session-1', 'messages'],
    });
  });

  it('skips draft handoff navigation when invalidateLocalDraftHandoffs runs before startSession resolves', async () => {
    const pendingStart = deferred<{ id: string }>();
    mockStartSession.mockReturnValueOnce(pendingStart.promise);
    act(() => {
      renderer = create(<Harness initialDraft="First draft" />);
    });

    let sending!: Promise<void>;
    act(() => {
      sending = currentControls().sendMessage({
        parts: [{ type: 'text', text: 'First draft' }],
      });
    });
    expect(mockStartSession).toHaveBeenCalledTimes(1);

    // Simulates tapping "New session" in the sidebar before React commits the new draft route.
    invalidateLocalDraftHandoffs();
    cacheService.setPersist('chat.interrupted_session_id', 'different-session');

    await act(async () => {
      pendingStart.resolve({ id: 'created-session-1' });
      await sending;
    });

    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('different-session');
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['agent-sessions'] });
  });

  it('seeds the session detail cache before draft handoff so the header keeps the agent on frame 0', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    jest.mocked(useQueryClient).mockReturnValueOnce(queryClient);
    let cachedAtHandoff: unknown;
    mockStartSession.mockImplementationOnce(async (input) => ({
      activeNodeId: null,
      agentId: input.agentId,
      createdAt: '2026-09-01T00:00:00.000Z',
      forkBoundaryMessageId: null,
      forkedFromSessionId: null,
      id: input.sessionId,
      isNameManuallyEdited: false,
      name: '',
      updatedAt: '2026-09-01T00:00:05.000Z',
    }));
    mockSetParams.mockImplementationOnce((params: { sessionId?: string }) => {
      if (params.sessionId) {
        cachedAtHandoff = queryClient.getQueryData(
          queryKeys.agentSessions.detail(params.sessionId),
        );
      }
    });

    try {
      act(() => {
        renderer = create(<Harness />);
      });
      await act(async () => {
        await currentControls().sendMessage({ parts: [{ type: 'text', text: 'Hello' }] });
      });

      const { sessionId } = mockStartSession.mock.calls[0][0];
      expect(cachedAtHandoff).toEqual(
        expect.objectContaining({
          agentId: 'agent-1',
          id: sessionId,
          lastActivityAt: '2026-09-01T00:00:05.000Z',
        }),
      );
      // Seeded detail must be immediately stale so authoritative server fields (e.g. lastActivityAt) load.
      expect(
        queryClient.getQueryState(queryKeys.agentSessions.detail(sessionId))?.dataUpdatedAt,
      ).toBe(0);
    } finally {
      queryClient.clear();
    }
  });

  it('keeps isBusy true and targets the primary answer on cancel while a handed-off new session observes', async () => {
    mockStartSession.mockImplementationOnce(async (input) => ({
      agentId: input.agentId,
      createdAt: '2026-09-01T00:00:00.000Z',
      id: input.sessionId,
      updatedAt: '2026-09-01T00:00:00.000Z',
    }));
    act(() => {
      renderer = create(<Harness />);
    });
    await act(async () => {
      await currentControls().sendMessage({
        parts: [{ type: 'text', text: 'Hello' }],
        additionalModelIds: ['provider::model-b'],
      });
    });

    const { assistantMessageId, sessionId } = mockStartSession.mock.calls[0][0];
    mockChatState.status = 'observing';
    mockChatState.activeTurn = null;
    act(() => {
      renderer?.update(<Harness sessionId={sessionId} />);
    });

    expect(currentControls().isBusy).toBe(true);
    expect(currentControls().canSend).toBe(false);

    await act(async () => {
      await currentControls().cancel();
    });
    expect(mockCancelTurn).toHaveBeenCalledWith(sessionId, assistantMessageId);

    act(() => {
      mockChatState.status = 'ready';
      for (const listener of mockChatListeners) listener();
    });

    expect(currentControls().isBusy).toBe(false);
  });
});

function imageMessage(id: string): AgentMessageView {
  return {
    createdAt: '2026-09-01T00:00:00.000Z',
    id,
    inferenceSnapshot: {
      status: 'supported',
      snapshot: {
        version: 1,
        imageGeneration: { mode: 'generate', paramValues: {} },
        model: {
          uniqueModelId: 'provider::image',
          providerId: 'provider',
          modelId: 'image',
          name: 'Image',
        },
        parameters: {},
        tools: [],
      },
    },
    modelId: 'provider::image',
    parts: [
      {
        id: 'file-1',
        type: 'file',
        fileEntryId: `output-${id}`,
        mediaType: 'image/png',
        purpose: 'artifact',
      },
    ],
    role: 'assistant',
    sessionId: 'session-1',
    stats: null,
    status: 'success',
    turnId: `turn-${id}`,
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function captureChatControls(value: AgentChatControls) {
  chatControls = value;
}

function captureDraftHandoff(value: ReturnType<typeof useAgentChatDraftHandoff>) {
  draftHandoff = value;
}

function currentControls() {
  if (!chatControls) {
    throw new Error('useAgentChatControls probe was not rendered.');
  }

  return chatControls;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}
