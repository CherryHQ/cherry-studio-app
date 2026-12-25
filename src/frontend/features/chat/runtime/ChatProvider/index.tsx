import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  type RefObject,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { v7 as uuidv7 } from 'uuid';

import {
  type ConversationImageResult,
  useConversationClientLifecycle,
} from '@/frontend/appShell/conversation';
import {
  type AgentChatDraftHandoff,
  type FocusSource,
  createAgentChatDraftHandoffState,
  getLocalDraftNavigationEpoch,
  useAgentChatDraftHandoffReceipt,
  chatHref,
  chatRouteParams,
} from '@/frontend/appShell/navigation/chat';
import { ToolInputPreviewProvider } from '@/frontend/components/Message';
import { queryKeys, useApiClient, useBackendModule } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { useDraftSshTarget } from '@/frontend/hooks/ssh/useDraftSshTarget';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import {
  type AgentCreateSessionInput,
  type AgentMessageView,
  AgentProtocolError,
  type AgentQueuedInput,
  type AgentSessionSnapshot,
  type AgentEditUserMessageInput,
  type AgentSubmitMessageInput,
} from '@/shared/contracts/agent';
import type { AgentSessionEntity } from '@/shared/data/api/schemas/agentSessions';
import type { UniqueModelId } from '@/shared/data/types/model';

import { latestAgentImageResult, latestConversationImageResult } from '../agentImageResult';
import { createPendingChatMessages } from '../agentMessageProjection';
import {
  AgentSessionChatClient,
  isAgentSessionExecuting,
  type AgentSessionChatState,
} from '../AgentSessionChatClient';
import { ChatComposers, type ComposerSeed, type PendingChatSend } from '../ChatComposers';
import { localImageResult } from '../localImageResult';
import {
  markDeletedMessagesInHistory,
  resetAgentMessageHistoryHead,
} from '../useAgentMessageHistoryWindow';

type AgentChatSendInput = AgentSubmitMessageInput & {
  agentId?: string;
  sessionModelId?: UniqueModelId;
  workspaceFolderId?: string;
  isNewSession: boolean;
  isCurrent: () => boolean;
};

export type { PendingChatSend } from '../ChatComposers';

type AgentChatContextValue = {
  client: AgentSessionChatClient;
  composers: ChatComposers;
  completeDraftHandoff: (sessionId: string) => void;
  getDraftHandoff: (sessionId: string | undefined) => AgentChatDraftHandoff | undefined;
  /** Session metadata changed outside an observed event, such as a fork creating a new Session. */
  onSessionChanged: (sessionId: string) => void;
  sendMessage: (input: AgentChatSendInput) => Promise<void>;
  createVoiceSession: (input: AgentCreateSessionInput) => Promise<void>;
  handoffCreatedSession: (created: AgentChatDraftHandoff) => void;
};

const EMPTY_AGENT_SESSION_STATE: AgentSessionChatState = Object.freeze({
  activeTurn: null,
  queuedInputs: Object.freeze([]),
  liveMessages: Object.freeze([]),
  pendingApprovals: Object.freeze([]),
  pendingQuestion: null,
  sessionId: '',
  status: 'idle',
});

const SNAPSHOT_FRESHNESS_MARGIN_MS = 5_000;

function isIdleObservationSnapshot(snapshot: AgentSessionSnapshot): boolean {
  return (
    snapshot.activeTurn === null &&
    snapshot.queuedInputs.length === 0 &&
    snapshot.activeUserMessage === null &&
    snapshot.streamingMessage === null &&
    !(snapshot.additionalMessages && snapshot.additionalMessages.length > 0)
  );
}

/**
 * Skip redundant refetches when opening an idle conversation whose persisted transcript queries
 * were just fetched after the Session's last mutation.
 */
function shouldInvalidateTranscriptQueryForSnapshot(
  query: {
    queryKey: readonly unknown[];
    state: { data: unknown; dataUpdatedAt: number; fetchStatus: string };
  },
  snapshot: AgentSessionSnapshot,
  prefixLength: number,
  now = Date.now(),
): boolean {
  const sessionUpdatedAt = Date.parse(snapshot.session.updatedAt);
  if (!Number.isFinite(sessionUpdatedAt)) return true;
  if (query.state.fetchStatus === 'fetching') {
    return now - sessionUpdatedAt <= SNAPSHOT_FRESHNESS_MARGIN_MS;
  }
  if (query.state.dataUpdatedAt <= 0 || query.state.data === undefined) return true;
  if (query.state.dataUpdatedAt - sessionUpdatedAt <= SNAPSHOT_FRESHNESS_MARGIN_MS) return true;

  // Live-edge message windows must also agree with the snapshot's selected leaf.
  const filter = query.queryKey[prefixLength];
  if (
    filter &&
    typeof filter === 'object' &&
    'settledOnly' in filter &&
    !(filter as { aroundMessageId?: unknown }).aroundMessageId
  ) {
    const data = query.state.data as
      | { pages?: readonly { items?: readonly { id?: string }[] }[] }
      | undefined;
    const headId = data?.pages?.[0]?.items?.[0]?.id ?? null;
    const activeNodeId = snapshot.session.activeNodeId ?? null;
    if (headId !== activeNodeId) return true;
  }
  return false;
}

const AgentChatContext = createContext<AgentChatContextValue | null>(null);

function ChatPathnameObserver({ pathnameRef }: { pathnameRef: RefObject<string> }) {
  const pathname = usePathname();
  useLayoutEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname, pathnameRef]);
  return null;
}

/** Owns the local Session observation client together with composer navigation. */
export function ChatProvider({ children }: PropsWithChildren) {
  const agent = useBackendModule('agent');
  const queryClient = useQueryClient();
  const pathnameRef = useRef('/');
  const router = useRouter();
  const openSession = useCommittedCallback((sessionId: string) => {
    const target = { kind: 'session' as const, sessionId };
    if (pathnameRef.current === '/') router.setParams(chatRouteParams(target));
    else router.replace(chatHref(target));
  });
  const [composers] = useState(() => new ChatComposers());
  const [draftHandoff] = useState(createAgentChatDraftHandoffState);
  const onSessionChanged = useCallback(
    (sessionId: string) => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.all() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.detail(sessionId) }),
      ]);
    },
    [queryClient],
  );
  const [client] = useState(
    () =>
      new AgentSessionChatClient(agent, {
        onSessionChanged,
        onBranchSelected: (sessionId) => resetAgentMessageHistoryHead(queryClient, sessionId),
        onTranscriptChanged: (sessionId, event) => {
          if (event?.messageIds.length) {
            markDeletedMessagesInHistory(queryClient, sessionId, event.messageIds);
          }
          void queryClient.invalidateQueries({
            queryKey: queryKeys.agentSessions.messages(sessionId),
          });
        },
        onSnapshotInstalled: (sessionId, snapshot, { isRefresh }) => {
          const queryKey = queryKeys.agentSessions.messages(sessionId);
          const skipFreshQueries = !isRefresh && isIdleObservationSnapshot(snapshot);
          void queryClient.invalidateQueries({
            queryKey,
            ...(skipFreshQueries
              ? {
                  predicate: (query) =>
                    shouldInvalidateTranscriptQueryForSnapshot(query, snapshot, queryKey.length),
                }
              : {}),
          });
        },
      }),
  );

  useConversationClientLifecycle(client);

  const handoffCreatedSession = useCallback(
    (created: AgentChatDraftHandoff) => {
      cacheService.setPersist('chat.last_agent_id', created.agentId);
      cacheService.setPersist('chat.interrupted_session_id', created.sessionId);
      draftHandoff.handoffToSession(created, openSession);
    },
    [draftHandoff, openSession],
  );
  const createVoiceSession = useCallback(
    async (input: AgentCreateSessionInput) => {
      await agent.createSession(input);
      onSessionChanged(input.sessionId);
    },
    [agent, onSessionChanged],
  );

  const sendMessage = useCallback(
    async ({
      agentId,
      isCurrent,
      isNewSession,
      sessionModelId,
      ...submission
    }: AgentChatSendInput) => {
      if (isNewSession) {
        if (!agentId) {
          throw new Error('Select an Agent before sending a message.');
        }
        const session = await client.startSession({
          ...submission,
          agentId,
          ...(sessionModelId ? { sessionModelId } : {}),
        });
        if (session?.id && session.agentId) {
          queryClient.setQueryData<AgentSessionEntity>(
            queryKeys.agentSessions.detail(session.id),
            (existing) =>
              existing
                ? undefined
                : {
                    ...session,
                    lastActivityAt: session.updatedAt ?? session.createdAt,
                  },
            { updatedAt: 0 },
          );
        }
        if (isCurrent()) {
          handoffCreatedSession({ agentId, sessionId: session.id });
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.all() });
        return;
      }
      await client.submitMessage(submission);
    },
    [client, handoffCreatedSession, queryClient],
  );
  const value = useMemo(
    () => ({
      client,
      composers,
      completeDraftHandoff: draftHandoff.complete,
      getDraftHandoff: draftHandoff.get,
      onSessionChanged,
      sendMessage,
      createVoiceSession,
      handoffCreatedSession,
    }),
    [
      client,
      composers,
      createVoiceSession,
      draftHandoff,
      handoffCreatedSession,
      onSessionChanged,
      sendMessage,
    ],
  );

  return (
    <AgentChatContext value={value}>
      <ChatPathnameObserver pathnameRef={pathnameRef} />
      <ToolInputPreviewProvider source={client.toolInputPreviews}>
        {children}
      </ToolInputPreviewProvider>
    </AgentChatContext>
  );
}

function useAgentChatContext() {
  const context = use(AgentChatContext);
  if (!context) {
    throw new Error('Agent chat hooks must be used within ChatProvider');
  }
  return context;
}

/** The observation client and its metadata invalidation, for the local read model. */
export function useAgentChatClient() {
  const { client, onSessionChanged } = useAgentChatContext();
  return { client, onSessionChanged };
}

/** The complete observed state of one Session; selectors below narrow it for the composer. */
export function useAgentSessionState(sessionId: string | undefined) {
  return useAgentSessionSelection(useAgentChatContext().client, sessionId, selectSessionState);
}

/** The named answers among the Session's live rows, in `ids` order; the same array while they read the same. */
export function useAgentLiveAnswers(
  sessionId: string | undefined,
  ids: readonly string[],
): readonly (AgentMessageView | undefined)[] {
  const idsKey = ids.join('\n');
  const select = useMemo(() => selectLiveAnswers(idsKey ? idsKey.split('\n') : []), [idsKey]);
  return useAgentSessionSelection(useAgentChatContext().client, sessionId, select);
}

function selectLiveAnswers(ids: readonly string[]) {
  let previous: readonly (AgentMessageView | undefined)[] = [];
  return (state: AgentSessionChatState) => {
    const next = ids.map((id) => state.liveMessages.find((message) => message.id === id));
    if (next.length === previous.length && next.every((message, i) => message === previous[i]))
      return previous;
    previous = next;
    return next;
  };
}

/** Retain the result as live messages settle into (or leave) the visible history window. */
export function useAgentChatImageResult(
  sessionId: string | undefined,
  persistedResult: ConversationImageResult | undefined,
) {
  const { client } = useAgentChatContext();
  const liveResult = useAgentSessionSelection(client, sessionId, selectImageResult);
  const [remembered, setRemembered] = useState<{
    sessionId: string | undefined;
    message: ConversationImageResult | undefined;
  }>({ sessionId, message: undefined });
  const liveImage = useMemo(
    () => (liveResult ? localImageResult(liveResult) : undefined),
    [liveResult],
  );
  const candidates = [remembered.message, persistedResult, liveImage].filter(
    (message): message is ConversationImageResult =>
      Boolean(message && message.sessionId === sessionId),
  );
  const latest = latestConversationImageResult(candidates);
  if (remembered.sessionId !== sessionId || remembered.message !== latest) {
    setRemembered({ sessionId, message: latest });
  }
  return latest;
}

/** Keeps the Draft composer mounted while its accepted first message becomes a Session route. */
export function useAgentChatDraftHandoff(
  sessionId: string | undefined,
): AgentChatDraftHandoff | undefined {
  const { completeDraftHandoff, getDraftHandoff } = useAgentChatContext();
  const handoff = getDraftHandoff(sessionId);

  return useAgentChatDraftHandoffReceipt(handoff, completeDraftHandoff);
}

export function useAgentChatControls(
  input: {
    agentId?: string;
    sshDraftId?: string;
    workspaceFolderId?: string | null;
    defaultWorkspaceFolderId?: string | null;
    sessionId?: string;
    composerKey: number;
    isFocused?: boolean;
    focusSource?: FocusSource;
  } & ComposerSeed,
) {
  const { client, composers, sendMessage, createVoiceSession, handoffCreatedSession } =
    useAgentChatContext();
  const {
    agentId,
    composerKey,
    defaultWorkspaceFolderId,
    focusSource,
    sessionId,
    workspaceFolderId,
    sshDraftId,
  } = input;
  const api = useApiClient();
  const isFocused = input.isFocused ?? true;
  const isHostAccepting = useSyncExternalStore(
    client.subscribeHostAccepting,
    client.isHostAccepting,
    client.isHostAccepting,
  );
  const ssh = useBackendModule('ssh');
  const prepareDraftSsh = useDraftSshTarget(ssh, sshDraftId, agentId, focusSource ?? isFocused);
  const draftAdmissionWait = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    return () => {
      draftAdmissionWait.current?.abort();
      draftAdmissionWait.current = null;
    };
  }, [composerKey, sessionId, agentId]);
  const activeTurnStatus = useAgentSessionSelection(client, sessionId, selectActiveTurnStatus);
  const observationStatus = useAgentSessionSelection(client, sessionId, selectObservationStatus);
  const isComposerBusy = useAgentSessionSelection(client, sessionId, selectComposerBusy);
  const isSessionExecuting = useAgentSessionSelection(client, sessionId, isAgentSessionExecuting);
  const isAdmitting = useAgentSessionSelection(client, sessionId, selectIsAdmitting);
  const resolveComposer = () => ({
    composerKey,
    sessionId,
    composer: composers.peek(sessionId) ?? composers.create(input),
  });
  const [owner, setOwner] = useState(resolveComposer);
  const currentOwner =
    owner.composerKey === composerKey && owner.sessionId === sessionId ? owner : resolveComposer();
  if (currentOwner !== owner) setOwner(currentOwner);
  const { composer } = currentOwner;
  const mountedComposer = useRef<typeof composer | null>(composer);
  useLayoutEffect(() => composer.mount(), [composer]);
  useLayoutEffect(() => composers.attach(sessionId, composer), [composers, sessionId, composer]);
  useLayoutEffect(() => {
    const update = () => {
      mountedComposer.current = (focusSource?.get() ?? isFocused) ? composer : null;
    };
    update();
    const unsubscribe = focusSource?.subscribe(update);
    return () => {
      unsubscribe?.();
      mountedComposer.current = null;
    };
  }, [composer, focusSource, isFocused]);
  const currentSubmission = useSyncExternalStore(
    composer.submission.subscribe,
    composer.submission.get,
    composer.submission.get,
  );
  const pending = currentSubmission?.send;
  const isSubmitting = Boolean(currentSubmission?.isSubmitting);
  const selectedMessageId = currentSubmission?.selectedMessageId;
  const selectSendReconciled = useCallback(
    (state: AgentSessionChatState) => {
      if (!pending) return false;
      const [user, assistant] = pending.messages;
      const activeNodeId = state.snapshot?.session.activeNodeId;
      return (
        state.queuedInputs.some((input) => input.userMessage.id === user.id) ||
        pending.messages.every((row) =>
          state.liveMessages.some((message) => message.id === row.id),
        ) ||
        // Admission selects the reserved answer. Any other selection belongs to the reader.
        (selectedMessageId !== undefined &&
          activeNodeId !== undefined &&
          activeNodeId !== selectedMessageId &&
          activeNodeId !== assistant.id)
      );
    },
    [pending, selectedMessageId],
  );
  // Observe the source rows before branch filtering, including queue updates after admission.
  const isSendReconciled = useAgentSessionSelection(client, sessionId, selectSendReconciled);
  const pendingSend = isSendReconciled ? undefined : pending;
  useLayoutEffect(() => {
    if (isSendReconciled && pending) composer.acknowledge(pending.messages[0].id);
  }, [composer, isSendReconciled, pending]);
  const cancellationSessionId = sessionId ?? pendingSend?.sessionId;
  const cancel = useCallback(() => {
    if (draftAdmissionWait.current) {
      draftAdmissionWait.current.abort();
      return Promise.resolve();
    }
    if (!cancellationSessionId) return Promise.resolve();
    const state = client.getState(cancellationSessionId);
    const messageId = selectRunningAnswerId(state);
    if (messageId) return client.cancelTurn(cancellationSessionId, messageId);
    const awaitingAnswerId =
      !isAdmitting &&
      !isSubmitting &&
      pendingSend?.isNewSession &&
      cancellationSessionId === pendingSend.sessionId &&
      (state.status === 'idle' || state.status === 'observing')
        ? pendingSend.messages[1]?.id
        : undefined;
    if (awaitingAnswerId) return client.cancelTurn(cancellationSessionId, awaitingAnswerId);
    // A settled or historical branch must not stop another model's background reply.
    return isAgentSessionExecuting(state)
      ? Promise.resolve()
      : client.cancelTurn(cancellationSessionId);
  }, [cancellationSessionId, client, isAdmitting, isSubmitting, pendingSend]);
  const voiceCreation = useRef<Promise<string | undefined> | undefined>(undefined);
  const [isCreatingVoiceSession, setIsCreatingVoiceSession] = useState(false);
  const ensureRealtimeSession = useCallback(
    (sessionModelId?: UniqueModelId) => {
      if (sessionId) return Promise.resolve(sessionId);
      if (voiceCreation.current) return voiceCreation.current;
      if (!agentId || !client.isHostAccepting() || composer.submission.get()?.isSubmitting)
        return Promise.resolve(undefined);
      const epoch = getLocalDraftNavigationEpoch();
      const isCurrent = () =>
        mountedComposer.current === composer && epoch === getLocalDraftNavigationEpoch();
      const id = uuidv7();
      const operation = (async () => {
        const folderId = defaultWorkspaceFolderId
          ? (await api.get(`/files/folders/${defaultWorkspaceFolderId}`))?.id
          : workspaceFolderId;
        if (!isCurrent()) return undefined;
        await createVoiceSession({
          agentId,
          sessionId: id,
          ...(folderId ? { workspaceFolderId: folderId } : {}),
          ...(sessionModelId ? { sessionModelId } : {}),
        });
        if (!isCurrent()) return undefined;
        composers.set(id, composer);
        handoffCreatedSession({ agentId, sessionId: id });
        return id;
      })().finally(() => {
        voiceCreation.current = undefined;
        setIsCreatingVoiceSession(false);
      });
      voiceCreation.current = operation;
      setIsCreatingVoiceSession(true);
      return operation;
    },
    [
      agentId,
      api,
      client,
      composer,
      composers,
      createVoiceSession,
      defaultWorkspaceFolderId,
      handoffCreatedSession,
      sessionId,
      workspaceFolderId,
    ],
  );
  const send = useCallback(
    async ({
      additionalModelIds,
      sessionModelId,
      ...message
    }: Omit<
      AgentSubmitMessageInput,
      'sessionId' | 'userMessageId' | 'assistantMessageId' | 'additionalReplies'
    > & {
      /** Further models answering the same question in parallel. */
      additionalModelIds?: readonly UniqueModelId[];
      /** The draft's persisted choice, separate from the first reply model. */
      sessionModelId?: UniqueModelId;
    }) => {
      // A tap can arrive before React commits a readiness change. Keep the draft in that case.
      if (!client.isHostAccepting() || (!sessionId && voiceCreation.current))
        throw Object.assign(new Error('The Agent Host is not accepting submissions.'), {
          name: 'AbortError',
        });
      const sendEpoch = getLocalDraftNavigationEpoch();
      const isCurrent = () =>
        mountedComposer.current === composer && sendEpoch === getLocalDraftNavigationEpoch();
      const request = {
        ...message,
        sessionId: sessionId ?? uuidv7(),
        userMessageId: uuidv7(),
        assistantMessageId: uuidv7(),
        ...(additionalModelIds?.length
          ? {
              additionalReplies: additionalModelIds.map((modelId) => ({
                modelId,
                assistantMessageId: uuidv7(),
              })),
            }
          : {}),
      };
      const pending: PendingChatSend = {
        sessionId: request.sessionId,
        isNewSession: !sessionId,
        messages: createPendingChatMessages(request),
      };
      const state = sessionId ? client.getState(sessionId) : undefined;
      if (!sessionId) composers.set(request.sessionId, composer);
      composer.submission.set({
        userMessageId: request.userMessageId,
        isSubmitting: true,
        selectedMessageId: state?.snapshot?.session.activeNodeId,
        // A follow-up behind a running answer waits in the queue, which displays it.
        ...(state && selectRunningAnswerId(state) ? {} : { send: pending }),
      });
      let startedSshAttachment = false;
      try {
        const shouldAutoBindDefaultSsh = !message.imageGeneration && !additionalModelIds?.length;
        const draftTarget =
          !sessionId && sshDraftId && !shouldAutoBindDefaultSsh
            ? ssh.getTarget(`draft:${sshDraftId}`)
            : null;
        const hasManualDraftTarget = Boolean(draftTarget && !draftTarget.defaultAgentId);
        const attachDraftSsh =
          !sessionId && sshDraftId && (shouldAutoBindDefaultSsh || hasManualDraftTarget);
        const resolveDefaultWorkspace = !sessionId && defaultWorkspaceFolderId;
        let initialWorkspaceFolderId = workspaceFolderId;
        if (resolveDefaultWorkspace || attachDraftSsh) {
          const controller = new AbortController();
          draftAdmissionWait.current = controller;
          const { signal } = controller;
          const { promise: aborted, reject } = Promise.withResolvers<never>();
          const onAbort = () => reject(signal.reason);
          signal.addEventListener('abort', onAbort, { once: true });
          try {
            if (resolveDefaultWorkspace) {
              const folder = await Promise.race([
                api.get(`/files/folders/${resolveDefaultWorkspace}`, { signal }),
                aborted,
              ]);
              signal.throwIfAborted();
              if (!isCurrent()) throw new DOMException('Draft closed', 'AbortError');
              // Admission validates the folder in its write transaction, including a trashed default.
              initialWorkspaceFolderId = folder?.id;
            }
            if (attachDraftSsh) {
              if (shouldAutoBindDefaultSsh) {
                await Promise.race([prepareDraftSsh(), aborted]);
                signal.throwIfAborted();
              }
              startedSshAttachment = true;
              await Promise.race([ssh.attachDraftTarget(sshDraftId, request.sessionId), aborted]);
            }
          } finally {
            signal.removeEventListener('abort', onAbort);
            if (draftAdmissionWait.current === controller) draftAdmissionWait.current = null;
          }
          signal.throwIfAborted();
        }
        await sendMessage({
          ...request,
          agentId,
          isCurrent,
          isNewSession: pending.isNewSession,
          ...(!sessionId && sessionModelId ? { sessionModelId } : {}),
          ...(!sessionId && initialWorkspaceFolderId
            ? { workspaceFolderId: initialWorkspaceFolderId }
            : {}),
        });
        if (!sessionId && sshDraftId) void ssh.releaseDraftTarget(sshDraftId).catch(() => {});
        composer.finish(request.userMessageId, true);
      } catch (error) {
        // The SSH runtime queues this behind any attachment still in progress.
        if (startedSshAttachment) void ssh.selectTarget(request.sessionId, null).catch(() => {});
        composer.finish(request.userMessageId, false);
        if (!sessionId && composers.get(request.sessionId) === composer)
          composers.delete(request.sessionId);
        // Stop during admission: the composer takes the draft back without a failure.
        throw error instanceof AgentProtocolError && error.view.code === 'CANCELLED'
          ? Object.assign(new Error(error.message), { name: 'AbortError' })
          : error;
      }
    },
    [
      agentId,
      api,
      client,
      composer,
      composers,
      defaultWorkspaceFolderId,
      prepareDraftSsh,
      sendMessage,
      sessionId,
      workspaceFolderId,
      sshDraftId,
      ssh,
    ],
  );
  const editMessage = useCallback(
    async ({
      additionalModelIds,
      ...edit
    }: Omit<AgentEditUserMessageInput, 'additionalReplies'> & {
      /** Further models answering the edited question in parallel. */
      additionalModelIds?: readonly UniqueModelId[];
    }) => {
      await client.editUserMessage({
        ...edit,
        ...(additionalModelIds?.length
          ? {
              additionalReplies: additionalModelIds.map((modelId) => ({
                modelId,
                assistantMessageId: uuidv7(),
              })),
            }
          : {}),
      });
    },
    [client],
  );
  const compactContext = useCallback(
    (messageId: string) =>
      sessionId
        ? client.compactContext({ sessionId, messageId })
        : Promise.resolve('unavailable' as const),
    [client, sessionId],
  );
  const isAwaitingNewSessionObservation = Boolean(
    pendingSend?.isNewSession &&
    sessionId === pendingSend.sessionId &&
    (observationStatus === 'idle' || observationStatus === 'observing'),
  );
  const canSend =
    !isHostAccepting ||
    isAdmitting ||
    isSubmitting ||
    isCreatingVoiceSession ||
    (isSessionExecuting && !isComposerBusy) ||
    (pendingSend && sessionId && observationStatus !== 'ready')
      ? false
      : undefined;
  const isApprovalPending =
    activeTurnStatus === 'awaiting-approval' || activeTurnStatus === 'awaiting-input';
  const isBusy = isAdmitting || isComposerBusy || isSubmitting || isAwaitingNewSessionObservation;
  const enteringUserMessageId = currentSubmission?.userMessageId;
  return useMemo(
    () => ({
      composer,
      cancel,
      compactContext,
      completePendingSend: composer.acknowledge,
      pendingSend,
      enteringUserMessageId,
      canSend,
      isApprovalPending,
      editMessage,
      ensureRealtimeSession,
      isBusy,
      sendMessage: send,
    }),
    [
      canSend,
      cancel,
      compactContext,
      composer,
      editMessage,
      ensureRealtimeSession,
      enteringUserMessageId,
      isApprovalPending,
      isBusy,
      pendingSend,
      send,
    ],
  );
}

function useAgentSessionSelection<TValue>(
  client: AgentSessionChatClient,
  sessionId: string | undefined,
  select: (state: AgentSessionChatState) => TValue,
): TValue {
  const subscribe = useCallback(
    (listener: () => void) => (sessionId ? client.subscribe(sessionId, listener) : () => undefined),
    [client, sessionId],
  );
  const getSnapshot = useCallback(
    () => select(sessionId ? client.getState(sessionId) : EMPTY_AGENT_SESSION_STATE),
    [client, select, sessionId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function selectActiveTurnStatus(state: AgentSessionChatState) {
  return state.activeTurn?.status;
}
function selectComposerBusy(state: AgentSessionChatState) {
  return Boolean(state.isSubmitting || selectRunningAnswerId(state));
}

/** The composer follows the selected branch, including its unstarted follow-up inputs. */
function selectRunningAnswerId(state: AgentSessionChatState): string | undefined {
  const turn = isAgentSessionExecuting(state) ? state.activeTurn : null;
  let id = state.snapshot?.session.activeNodeId ?? turn?.assistantMessageId;
  while (id) {
    const message = state.liveMessages.find((candidate) => candidate.id === id);
    if (message) {
      if (message.role === 'assistant')
        return message.status === 'pending' || message.status === 'streaming'
          ? message.id
          : undefined;
      id = message.parentId ?? '';
    } else {
      const queued = state.queuedInputs.find(
        (input) => input.assistantMessageId === id || input.userMessage.id === id,
      );
      if (!queued) return id === turn?.assistantMessageId ? id : undefined;
      id = queued.userMessage.parentId ?? '';
    }
  }
  return undefined;
}

export type AgentRuntimeStatusView = Readonly<{
  status: AgentSessionChatState['status'];
  error: unknown;
  isRetrying: boolean;
  isPaused: boolean;
  contextStatus: AgentSessionChatState['contextStatus'];
}>;

function createRuntimeStatusSelector() {
  let previous: AgentRuntimeStatusView | undefined;
  return (state: AgentSessionChatState): AgentRuntimeStatusView => {
    const isRetrying =
      state.activeTurn?.status === 'running' && state.activeTurn.isRetrying === true;
    const isPaused = state.activeTurn?.status === 'running' && state.activeTurn.isPaused === true;
    if (
      previous &&
      previous.status === state.status &&
      previous.error === state.error &&
      previous.isRetrying === isRetrying &&
      previous.isPaused === isPaused &&
      previous.contextStatus === state.contextStatus
    ) {
      return previous;
    }
    previous = {
      status: state.status,
      error: state.error,
      isRetrying,
      isPaused,
      contextStatus: state.contextStatus,
    };
    return previous;
  };
}

/** Narrow runtime status slice so streamed message deltas do not re-render status notices. */
export function useAgentRuntimeStatus(sessionId: string | undefined): AgentRuntimeStatusView {
  const { client } = useAgentChatContext();
  const select = useMemo(() => createRuntimeStatusSelector(), []);
  return useAgentSessionSelection(client, sessionId, select);
}

/** Queue subscribers do not rerender for streamed message content. */
export function useAgentQueuedInputs(sessionId: string | undefined): readonly AgentQueuedInput[] {
  const { client } = useAgentChatContext();
  return useAgentSessionSelection(client, sessionId, selectQueuedInputs);
}

/** Whether any answer is actively generating in this Session; stable across streamed text deltas. */
export function useAgentSessionExecuting(sessionId: string | undefined): boolean {
  const { client } = useAgentChatContext();
  return useAgentSessionSelection(client, sessionId, isAgentSessionExecuting);
}

function selectQueuedInputs(state: AgentSessionChatState) {
  return state.queuedInputs;
}
function selectIsAdmitting(state: AgentSessionChatState) {
  return Boolean(state.isSubmitting);
}
function selectImageResult(state: AgentSessionChatState) {
  return latestAgentImageResult(state.liveMessages);
}
function selectSessionState(state: AgentSessionChatState) {
  return state;
}
function selectObservationStatus(state: AgentSessionChatState) {
  return state.status;
}
