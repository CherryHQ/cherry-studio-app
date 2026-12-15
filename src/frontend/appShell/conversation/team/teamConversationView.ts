import type {
  TeamConversation,
  TeamConversationState,
  TeamMessage,
  TeamToolContentRef,
} from '@/shared/contracts/teamAgent';
import type { CherryMessagePart } from '@/shared/data/types/message';

import type {
  Availability,
  ConversationAction,
  ConversationInteractionResponse,
  ConversationMessage,
  ConversationSnapshot,
  ResourceRead,
} from '../contracts';

type AttachmentPlaceholder = Extract<
  TeamMessage['parts'][number],
  { type: 'attachment-placeholder' }
>;
const ATTACHMENT_LABELS = { image: 'Image', file: 'File', artifact: 'Artifact' } as const;

function defaultAttachmentPlaceholder({ kind, name }: AttachmentPlaceholder) {
  const label = ATTACHMENT_LABELS[kind];
  return name ? `[${label}: ${name} — view on web]` : `[${label} — view on web]`;
}

/** Remote parts always cross the display-only tool boundary, including an empty tools array. */
export function createTeamConversationProjector(
  scope: string,
  formatAttachmentPlaceholder: (
    part: AttachmentPlaceholder,
  ) => string = defaultAttachmentPlaceholder,
) {
  const cacheByConversation = new WeakMap<
    TeamConversation,
    WeakMap<TeamMessage, ConversationMessage>
  >();
  let cachedPendingAssistant: { runId: string; message: ConversationMessage } | undefined;
  const id = (value: string) => JSON.stringify([scope, value]);
  const pendingAssistantMessage = (runId: string): ConversationMessage => {
    if (cachedPendingAssistant?.runId !== runId) {
      const key = id(`pending-assistant:${runId}`);
      cachedPendingAssistant = {
        runId,
        message: {
          key,
          state: 'streaming',
          completeness: 'partial',
          display: {
            id: key,
            role: 'assistant',
            status: 'pending',
            data: { parts: [] },
          },
          actions: {},
          tools: [],
        },
      };
    }
    return cachedPendingAssistant.message;
  };
  const projectMessage = (
    cache: WeakMap<TeamMessage, ConversationMessage>,
    conversation: TeamConversation,
    value: TeamMessage,
  ): ConversationMessage => {
    const old = cache.get(value);
    if (old) return old;
    const resource = (
      toolId: string,
      suffix: 'input' | 'output',
      inlineValue: TeamMessage['tools'][number]['input'] | undefined,
      ref: TeamToolContentRef | undefined,
    ): ResourceRead | undefined => {
      if (ref) {
        return {
          kind: 'deferred',
          key: id(`${toolId}:${suffix}:${ref.key}`),
          read: async (signal) => ({
            kind: 'text',
            text: await conversation.readPartContent(ref, signal),
            complete: true,
          }),
        };
      }
      if (inlineValue === undefined) return undefined;
      return {
        kind: 'inline',
        value: { kind: 'json', value: inlineValue, complete: true },
      };
    };
    const tools = value.tools.map((tool) => {
      const output = resource(tool.id, 'output', tool.output, tool.outputRef);
      return {
        key: id(tool.id),
        title: tool.name,
        state: tool.state,
        input: resource(tool.id, 'input', tool.input, tool.inputRef)!,
        ...(output !== undefined ? { output } : {}),
      };
    });
    const parts = value.parts.flatMap((part): CherryMessagePart[] => {
      if (part.type === 'attachment-placeholder')
        return [{ type: 'text', text: formatAttachmentPlaceholder(part), state: 'done' }];
      if (part.type !== 'tool') return [{ type: part.type, text: part.text, state: part.state }];
      const tool = value.tools.find((item) => item.id === part.id);
      if (!tool) return [];
      const base = {
        type: 'dynamic-tool' as const,
        toolName: 'team_tool',
        toolCallId: id(tool.id),
        input: undefined,
      };
      return [
        tool.state === 'failed'
          ? { ...base, state: 'output-error', errorText: '' }
          : tool.state === 'completed'
            ? { ...base, state: 'output-available', output: undefined }
            : { ...base, state: 'input-available' },
      ];
    });
    const result: ConversationMessage = {
      key: id(value.id),
      state: value.status,
      completeness: value.status === 'streaming' ? 'partial' : 'complete',
      display: {
        id: id(value.id),
        role: value.role,
        createdAt: value.createdAt,
        usage: value.usage,
        ...(value.modelName ? { modelName: value.modelName } : {}),
        status:
          value.status === 'streaming'
            ? 'pending'
            : value.status === 'cancelled' || value.status === 'interrupted'
              ? 'paused'
              : value.status,
        data: { parts, partKeys: value.parts.map((part) => id(part.id)) },
      },
      actions: {},
      tools,
    };
    cache.set(value, result);
    return result;
  };
  return (
    state: TeamConversationState,
    conversation: TeamConversation,
    agentId: string,
    title: string,
    options?: { isNewSession?: boolean },
  ): ConversationSnapshot => {
    let cache = cacheByConversation.get(conversation);
    if (!cache) {
      cache = new WeakMap<TeamMessage, ConversationMessage>();
      cacheByConversation.set(conversation, cache);
    }
    const view = state.view;
    const projectedMessages =
      view?.messages.map((item) => projectMessage(cache, conversation, item)) ?? [];
    const hasStreamingAssistant = Boolean(
      view?.messages.some((item) => item.role === 'assistant' && item.status === 'streaming'),
    );
    // Show the standard pending assistant placeholder while a run has started and no streaming
    // assistant reply or pending interaction is present yet (avoiding duplicates when Hermes
    // appends queued user messages after an already-streaming assistant reply).
    const showPendingAssistant =
      !state.pendingSubmission &&
      view?.run?.state === 'running' &&
      view.pending.length === 0 &&
      !hasStreamingAssistant &&
      view.messages.at(-1)?.role === 'user';
    if (!showPendingAssistant) cachedPendingAssistant = undefined;
    const liveMessages = showPendingAssistant
      ? [...projectedMessages, pendingAssistantMessage(view.run!.id)]
      : projectedMessages;
    const availability: Availability =
      state.phase === 'current'
        ? { state: 'enabled' }
        : { state: 'disabled', reason: 'synchronizing' };
    const action = <I>(execute: (input: I) => Promise<void>): ConversationAction<I, void> => ({
      availability,
      execute: async (input) => {
        try {
          await execute(input);
          return { state: 'applied', value: undefined };
        } catch {
          return {
            state: 'rejected',
            failure: { code: 'target-unavailable', retry: 'read-again' },
          };
        }
      },
    });
    return {
      title,
      agentId,
      isSubmitting: state.submitting || Boolean(state.pendingSubmission),
      ...(options?.isNewSession ? { hasHistoryBeforeExecution: false } : {}),
      freshness:
        state.phase === 'retired'
          ? { state: 'retired' }
          : state.phase === 'loading'
            ? { state: 'loading' }
            : state.phase === 'error'
              ? { state: 'cached', reason: 'offline' }
              : { state: 'current' },
      liveMessages,
      executions:
        view?.run && !['missing', 'unknown', 'busy'].includes(view.run.state)
          ? [
              {
                id: view.run.id,
                state:
                  view.run.state === 'running'
                    ? view.pending.length
                      ? view.pending[0].kind === 'approval'
                        ? 'awaiting-approval'
                        : 'awaiting-input'
                      : 'running'
                    : view.run.state === 'cancelled'
                      ? 'cancelled'
                      : view.run.state === 'failed'
                        ? 'failed'
                        : 'completed',
                ...(view.canStop ? { cancel: action(() => conversation.stop()) } : {}),
              },
            ]
          : [],
      interactions: view?.canRespond
        ? view.pending.map((pending) => ({
            id: pending.id,
            execution: pending.requestId,
            kind: pending.kind === 'approval' ? ('decision' as const) : ('question' as const),
            title: pending.text,
            state: 'pending' as const,
            input:
              pending.kind === 'approval'
                ? { kind: 'inline', value: { kind: 'json', value: pending.text, complete: true } }
                : {
                    kind: 'inline',
                    value: {
                      kind: 'question',
                      questions: [{ question: pending.text, multiple: false, options: [] }],
                    },
                  },
            respond: action<ConversationInteractionResponse>((reply) => {
              if (
                pending.kind === 'approval' &&
                (reply.kind === 'approve' || reply.kind === 'deny')
              )
                return conversation.respond(pending.id, pending.requestId, {
                  decision: reply.kind === 'approve' ? 'allow' : 'deny',
                });
              if (pending.kind === 'clarify' && reply.kind === 'answer')
                return conversation.respond(pending.id, pending.requestId, {
                  text: Object.values(reply.answers)[0] ?? '',
                });
              return Promise.reject(new Error('Unsupported team interaction'));
            }),
          }))
        : [],
    };
  };
}
