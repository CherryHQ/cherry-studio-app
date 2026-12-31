import {
  type Availability,
  type ConversationAction,
  type ConversationInteraction,
  type ConversationInteractionResponse,
  type ConversationMessage,
  type ConversationRef,
  type ConversationSnapshot,
  type OperationOutcome,
  ConversationReadError,
  localConversationFailure,
} from '@/frontend/appShell/conversation';
import type { AgentApprovalView, AgentMessageView } from '@/shared/contracts/agent';
import { isHealthToolRef } from '@/shared/data/builtInTools/catalog';
import type { UniqueModelId } from '@/shared/data/types/model';
import { editableReplyParts } from '@/shared/utils/assistantReply';

import {
  type AgentMessageListProjectionCache,
  createAgentMessageListProjectionCache,
  toAgentMessageListItem,
} from './agentMessageProjection';
import {
  type AgentSessionChatClient,
  type AgentSessionChatState,
  isAgentSessionBusy,
  isAgentSessionExecuting,
} from './AgentSessionChatClient';
import { localImageResult } from './localImageResult';

export const LOCAL_CONVERSATION_SOURCE = { kind: 'local' } as const;
const EMPTY_INTERACTIONS: readonly ConversationInteraction[] = Object.freeze([]);
const CURRENT_FRESHNESS: ConversationSnapshot['freshness'] = Object.freeze({ state: 'current' });
const LOADING_FRESHNESS: ConversationSnapshot['freshness'] = Object.freeze({ state: 'loading' });

function localMcpApproval({
  toolRef,
  input,
}: AgentApprovalView): ConversationInteraction['localMcp'] {
  if (toolRef.source === 'mcp') return { serverId: toolRef.serverId };
  if (
    toolRef.capabilityId !== 'agent_set_mcp_binding' ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  )
    return;
  const { agent_id, server_id, state } = input;
  if (
    typeof agent_id === 'string' &&
    typeof server_id === 'string' &&
    (state === 'enabled' || state === 'disabled' || state === 'removed')
  ) {
    return { serverId: server_id, binding: { agentId: agent_id, state } };
  }
}

/** Rows shown without a Session client, such as the share selector; they carry no actions. */
export function projectLocalTranscriptMessage(
  message: AgentMessageView,
  cache?: AgentMessageListProjectionCache,
): ConversationMessage {
  return {
    key: message.id,
    state: message.status,
    completeness: 'complete',
    display: toAgentMessageListItem(message, cache) ?? {
      id: message.id,
      role: message.role,
      status: 'success',
      data: {},
      createdAt: message.createdAt,
    },
    imageResult: localImageResult(message),
    actions: {},
  };
}

/**
 * Projects one local Session's client state into the shared read model. Local execution settles
 * in-process, so every action resolves to applied or rejected; the client remains the only owner
 * of observation and admission.
 */
export function createLocalConversationProjector(input: {
  client: Pick<
    AgentSessionChatClient,
    | 'getState'
    | 'cancelTurn'
    | 'respondApproval'
    | 'respondQuestion'
    | 'retryMessage'
    | 'editUserMessage'
    | 'forkSession'
    | 'deleteTurn'
    | 'selectMessage'
  >;
  sessionId: string;
  onSessionChanged?: (sessionId: string) => void;
}) {
  const { client, sessionId } = input;
  const cache = createAgentMessageListProjectionCache();
  const messages = new WeakMap<
    AgentMessageView,
    {
      hasLostObservation: boolean;
      retrying: boolean;
      switchingModelName: string | null;
      message: ConversationMessage;
    }
  >();
  let history:
    | {
        source: readonly AgentMessageView[];
        pendingRetryMessageId?: string;
        messages: ConversationMessage[];
      }
    | undefined;
  let cachedFreshness:
    | {
        status: AgentSessionChatState['status'];
        error: unknown;
        value: ConversationSnapshot['freshness'];
      }
    | undefined;
  let cachedInteractions:
    | {
        pendingApprovals: AgentSessionChatState['pendingApprovals'];
        pendingQuestion: AgentSessionChatState['pendingQuestion'];
        isError: boolean;
        healthProviders: string;
        value: readonly ConversationInteraction[];
      }
    | undefined;
  const outcome = async <T>(run: () => Promise<T>): Promise<OperationOutcome<T>> => {
    try {
      return { state: 'applied', value: await run() };
    } catch (error) {
      return { state: 'rejected', failure: localConversationFailure(error) };
    }
  };
  const availability = (state: AgentSessionChatState, requiresIdle: boolean): Availability =>
    requiresIdle && isAgentSessionBusy(state)
      ? { state: 'disabled', reason: 'busy' }
      : state.status === 'error'
        ? { state: 'disabled', reason: 'synchronizing' }
        : { state: 'enabled' };
  function action<Input, Output>(
    state: AgentSessionChatState | undefined,
    requiresIdle: boolean,
    run: (value: Input) => Promise<Output>,
  ): ConversationAction<Input, Output> {
    return {
      get availability() {
        return availability(state ?? client.getState(sessionId), requiresIdle);
      },
      execute: (value) => {
        const current = client.getState(sessionId);
        if (requiresIdle && isAgentSessionBusy(current))
          return Promise.resolve({
            state: 'rejected',
            failure: { code: 'conflict', retry: 'read-again' },
          });
        return outcome(() => run(value));
      },
    };
  }
  return {
    message(message: AgentMessageView, state: AgentSessionChatState): ConversationMessage {
      const isSettled = message.status !== 'pending' && message.status !== 'streaming';
      const retrying =
        isSettled && message.status !== 'success' && state.pendingRetryMessageId === message.id;
      const hasLostObservation = !isSettled && state.status === 'error';
      const switchingModelName =
        !isSettled &&
        message.role === 'assistant' &&
        state.activeTurn?.status === 'running' &&
        state.activeTurn.assistantMessageId === message.id
          ? (state.activeTurn.switchingModelName ?? null)
          : null;
      const cached = messages.get(message);
      if (
        cached?.retrying === retrying &&
        cached.hasLostObservation === hasLostObservation &&
        cached.switchingModelName === switchingModelName
      )
        return cached.message;
      const canModify = isSettled && !retrying && message.role !== 'system';
      const { turnId } = message;
      const transcript = projectLocalTranscriptMessage(
        retrying ? { ...message, status: 'pending', parts: [], stats: null } : message,
        cache,
      );
      const display = hasLostObservation
        ? { ...transcript.display, status: 'error' as const }
        : transcript.display;
      const projected: ConversationMessage = {
        ...transcript,
        // Stop withholding a partial citation without inventing a terminal runtime message.
        display: switchingModelName ? { ...display, switchingModelName } : display,
        actions: {
          ...(message.role === 'assistant' &&
          message.status === 'success' &&
          editableReplyParts(message.parts).length > 0
            ? {
                editAnswer: {
                  get availability() {
                    return availability(client.getState(sessionId), true);
                  },
                },
              }
            : {}),
          // Answers switch in place; switching only changes what is shown, so it never waits.
          ...(message.siblings
            ? {
                select: action<{ messageId: string }, void>(
                  undefined,
                  false,
                  async ({ messageId }) => {
                    await client.selectMessage(sessionId, messageId);
                  },
                ),
              }
            : {}),
          ...(canModify && message.role === 'assistant' && turnId
            ? {
                remove: action<void, void>(undefined, true, () =>
                  client.deleteTurn(sessionId, turnId, message.id),
                ),
              }
            : {}),
          ...(canModify && message.role === 'user'
            ? {
                editQuestion: action<{ text: string }, void>(undefined, true, ({ text }) =>
                  client.editUserMessage({ sessionId, messageId: message.id, text }),
                ),
              }
            : {}),
          ...(canModify && message.role === 'assistant'
            ? {
                retry: Object.assign(
                  action<void, ConversationRef | void>(undefined, true, async () => {
                    const next = await client.retryMessage({ sessionId, messageId: message.id });
                    if (next) {
                      input.onSessionChanged?.(next.id);
                      return { source: LOCAL_CONVERSATION_SOURCE, sessionId: next.id };
                    }
                  }),
                  { modelId: message.modelId },
                ),
                answerWith: action<{ modelId: UniqueModelId }, void>(
                  undefined,
                  true,
                  async ({ modelId }) => {
                    await client.retryMessage({ sessionId, messageId: message.id, modelId });
                  },
                ),
                fork: action<{ title?: string }, ConversationRef>(
                  undefined,
                  true,
                  async ({ title }) => {
                    const fork = await client.forkSession(sessionId, message.id, title);
                    input.onSessionChanged?.(fork.id);
                    return { source: LOCAL_CONVERSATION_SOURCE, sessionId: fork.id };
                  },
                ),
              }
            : {}),
        },
      };
      messages.set(message, {
        hasLostObservation,
        retrying,
        switchingModelName,
        message: projected,
      });
      return projected;
    },
    /** Rows keep their array while only live state streams, so history consumers stay put. */
    history(
      source: readonly AgentMessageView[],
      state: AgentSessionChatState,
    ): readonly ConversationMessage[] {
      if (
        history?.source !== source ||
        history.pendingRetryMessageId !== state.pendingRetryMessageId
      )
        history = {
          source,
          pendingRetryMessageId: state.pendingRetryMessageId,
          messages: source.map((message) => this.message(message, state)),
        };
      return history.messages;
    },
    snapshot(state: AgentSessionChatState, title: string | undefined): ConversationSnapshot {
      const turn = state.activeTurn;
      const freshness =
        cachedFreshness &&
        cachedFreshness.status === state.status &&
        cachedFreshness.error === state.error
          ? cachedFreshness.value
          : (() => {
              const value: ConversationSnapshot['freshness'] =
                state.status === 'error'
                  ? { state: 'unavailable', failure: localConversationFailure(state.error) }
                  : state.status === 'ready'
                    ? CURRENT_FRESHNESS
                    : LOADING_FRESHNESS;
              cachedFreshness = { status: state.status, error: state.error, value };
              return value;
            })();
      const isError = state.status === 'error';
      let interactions: readonly ConversationInteraction[];
      if (state.pendingApprovals.length === 0 && !state.pendingQuestion) {
        interactions = EMPTY_INTERACTIONS;
        cachedInteractions = undefined;
      } else {
        const healthProviders = state.pendingApprovals
          .map((approval) => {
            if (!isHealthToolRef(approval.toolRef)) return '';
            const inference = state.liveMessages.find(
              (message) => message.role === 'assistant' && message.turnId === approval.turnId,
            )?.inferenceSnapshot;
            return inference?.status === 'supported' ? inference.snapshot.model.providerId : '';
          })
          .join('\0');
        if (
          cachedInteractions &&
          cachedInteractions.pendingApprovals === state.pendingApprovals &&
          cachedInteractions.pendingQuestion === state.pendingQuestion &&
          cachedInteractions.isError === isError &&
          cachedInteractions.healthProviders === healthProviders
        ) {
          interactions = cachedInteractions.value;
        } else {
          const nextInteractions: ConversationInteraction[] = state.pendingApprovals.map(
            (approval) => {
              const inputKey = JSON.stringify(approval.input);
              const localMcp = localMcpApproval(approval);
              const isHealth = isHealthToolRef(approval.toolRef);
              const inference = isHealth
                ? state.liveMessages.find(
                    (message) => message.role === 'assistant' && message.turnId === approval.turnId,
                  )?.inferenceSnapshot
                : undefined;
              return {
                id: approval.id,
                execution: approval.turnId,
                kind: 'decision',
                title: approval.displayName,
                ...(localMcp ? { localMcp } : {}),
                canRemember: approval.canRemember,
                toolName:
                  approval.toolRef.source === 'builtin' ? approval.toolRef.capabilityId : undefined,
                state: 'pending',
                ...(approval.toolRef.source === 'builtin' &&
                approval.toolRef.capabilityId === 'service_connect'
                  ? { localServiceSetup: true }
                  : {}),
                ...(isHealth
                  ? {
                      healthDataSharing: {
                        providerId:
                          inference?.status === 'supported'
                            ? inference.snapshot.model.providerId
                            : null,
                      },
                    }
                  : {}),
                input: {
                  kind: 'inline',
                  value: { kind: 'json', value: approval.input, complete: true },
                },
                respond: action<ConversationInteractionResponse, void>(
                  state,
                  false,
                  async (decision) => {
                    if (
                      (decision.kind !== 'approve' && decision.kind !== 'deny') ||
                      (decision.kind === 'deny' && decision.reason)
                    )
                      throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
                    // A replaced payload under the same id is a different decision.
                    const current = client
                      .getState(sessionId)
                      .pendingApprovals.find((candidate) => candidate.id === approval.id);
                    if (
                      !current ||
                      current.turnId !== approval.turnId ||
                      (decision.kind === 'approve' &&
                        decision.rememberForSession &&
                        (!approval.canRemember || !current.canRemember)) ||
                      JSON.stringify(current.input) !== inputKey
                    )
                      throw new ConversationReadError({ code: 'conflict', retry: 'read-again' });
                    if (decision.kind === 'approve' && decision.rememberForSession)
                      await client.respondApproval(sessionId, approval.id, decision.kind, true);
                    else await client.respondApproval(sessionId, approval.id, decision.kind);
                  },
                ),
              };
            },
          );
          const question = state.pendingQuestion;
          if (question) {
            const key = JSON.stringify(question);
            nextInteractions.push({
              id: question.toolCallId,
              execution: question.turnId,
              kind: 'question',
              title: question.question.questions.map((item) => item.question).join(' · '),
              state: 'pending',
              input: {
                kind: 'inline',
                value: { kind: 'user-question', question: question.question },
              },
              respond: action<ConversationInteractionResponse, void>(
                state,
                false,
                async (response) => {
                  if (response.kind !== 'user-answer')
                    throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
                  if (JSON.stringify(client.getState(sessionId).pendingQuestion) !== key)
                    throw new ConversationReadError({ code: 'conflict', retry: 'read-again' });
                  await client.respondQuestion(sessionId, question.toolCallId, response.answer);
                },
              ),
            });
          }
          cachedInteractions = {
            pendingApprovals: state.pendingApprovals,
            pendingQuestion: state.pendingQuestion,
            isError,
            healthProviders,
            value: nextInteractions,
          };
          interactions = nextInteractions;
        }
      }
      return {
        isSubmitting: state.isSubmitting,
        isMessageActionBusy: isAgentSessionBusy(state),
        agentId: state.snapshot?.agent.id,
        title: state.snapshot?.session.name ?? title ?? '',
        freshness,
        liveMessages: state.liveMessages.map((message) => this.message(message, state)),
        interactions,
        executions: turn
          ? [
              {
                id: turn.id,
                assistantMessageId: turn.assistantMessageId,
                state: turn.status === 'cancelling' ? 'finalizing' : turn.status,
                ...(isAgentSessionExecuting(state) || state.isSubmitting
                  ? {
                      cancel: action<void, void>(state, false, async () => {
                        if (client.getState(sessionId).activeTurn?.id !== turn.id)
                          throw new ConversationReadError({
                            code: 'conflict',
                            retry: 'read-again',
                          });
                        await client.cancelTurn(sessionId);
                      }),
                    }
                  : {}),
              },
            ]
          : [],
        enteringMessageKey: state.enteringUserMessageId,
        hasHistoryBeforeExecution: state.hasHistoryBeforeActiveTurn,
      };
    },
  };
}
