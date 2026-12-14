import type { EmployeeChatStreamEvent, EmployeeView } from './employeeProtocol';

type Message = EmployeeView['messages'][number];
type Part = Message['parts'][number];

export type EmployeeTranscript = EmployeeView & { generation: number };

function mergeParts(older: Part[], newer: Part[]): Part[] {
  const parts = [...older];
  const indices = new Map(
    older.flatMap((part, index) => (part?.partId ? [[part.partId, index] as const] : [])),
  );
  for (const part of newer) {
    const index = part?.partId ? indices.get(part.partId) : undefined;
    if (index === undefined) {
      if (part?.partId) indices.set(part.partId, parts.length);
      parts.push(part);
    } else parts[index] = part;
  }
  return parts;
}

function reset(state: EmployeeTranscript | undefined, view: EmployeeView): EmployeeTranscript {
  const next = { ...view, generation: (state?.generation ?? 0) + 1 };
  if (state?.cursor === undefined || view.cursor === undefined || !view.messages.length)
    return next;

  const previous = new Map(state.messages.map((message, index) => [message.id, index]));
  if (!view.messages.some(({ id }) => previous.has(id))) return next;
  const overlap = previous.get(view.messages[0].id);
  return {
    ...next,
    generation: state.generation,
    before: overlap === undefined ? view.before : state.before,
    messages:
      overlap === undefined
        ? view.messages
        : [...state.messages.slice(0, overlap), ...view.messages],
  };
}

/** Pure transcript state transition for enterprise employee v2 streams and reset snapshots. */
export function reduceEmployeeChatEvent(
  state: EmployeeTranscript | undefined,
  event: EmployeeChatStreamEvent,
): EmployeeTranscript | undefined {
  if (event.type === 'reset') return reset(state, event.view);
  if (!state) return undefined;
  if ('entryId' in event && BigInt(event.entryId) <= BigInt(state.cursor ?? '0')) return state;

  const status = {
    run: event.run === undefined ? state.run : event.run,
    queued: event.queued ?? state.queued,
    pending: event.pending ?? state.pending,
  };
  if (event.type === 'live') return { ...state, ...status, live: event.live };
  if (event.type === 'live-delta') {
    if (state.live?.stepId !== event.stepId) return state;
    const parts = [...state.live.parts];
    for (const { partIndex, type, textDelta } of event.deltas) {
      const part = parts[partIndex];
      if (part && (part.type === 'text' || part.type === 'reasoning') && part.type === type) {
        parts[partIndex] = { ...part, text: part.text + textDelta };
      }
    }
    return { ...state, ...status, live: { ...state.live, parts } };
  }
  let messages: Message[];
  if (event.type === 'message') {
    const byId = new Map(state.messages.map((message) => [message.id, message]));
    for (const message of event.messages) {
      const old = byId.get(message.id);
      byId.set(
        message.id,
        old ? { ...old, ...message, parts: mergeParts(old.parts, message.parts) } : message,
      );
    }
    messages = [...byId.values()];
  } else if (event.type === 'patch') {
    const patches = new Map(event.patches.map((patch) => [patch.toolCallId, patch]));
    messages = state.messages.map((message) => {
      if (message.id !== event.messageId) return message;
      return {
        ...message,
        parts: message.parts.map((part): Part => {
          const patch = part?.type === 'dynamic-tool' ? patches.get(part.toolCallId) : undefined;
          if (!patch || part?.type !== 'dynamic-tool') return part;
          const { type, partId, toolName, input, inputRef } = part;
          return { type, partId, toolName, input, inputRef, ...patch };
        }),
      };
    });
  } else {
    const replies = new Map(event.replies.map((reply) => [reply.messageId, reply]));
    messages = state.messages.map((message) => {
      const reply = replies.get(message.id);
      if (!reply) return message;
      const parts = reply.interruptOpenTools
        ? message.parts.map(
            (part): Part =>
              part?.type === 'dynamic-tool' && part.state === 'input-available'
                ? { ...part, state: 'output-error', errorText: 'interrupted' }
                : part,
          )
        : message.parts;
      return {
        ...message,
        ...reply.meta,
        parts: reply.artifacts ? mergeParts(parts, reply.artifacts) : parts,
      };
    });
  }
  return {
    ...state,
    ...status,
    messages,
    live: null,
    cursor: 'entryId' in event ? event.entryId : state.cursor,
  };
}

/** Prepends an older message page while preserving order and omitting already loaded messages. */
export function prependHistoryPage(
  state: EmployeeTranscript,
  page: Pick<EmployeeView, 'messages' | 'before'>,
): EmployeeTranscript {
  const loaded = new Set(state.messages.map(({ id }) => id));
  return {
    ...state,
    before: page.before,
    messages: [...page.messages.filter(({ id }) => !loaded.has(id)), ...state.messages],
  };
}
