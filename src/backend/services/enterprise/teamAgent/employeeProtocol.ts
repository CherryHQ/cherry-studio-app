import * as z from 'zod';

import {
  TeamAgentError,
  type TeamChatView,
  type TeamMessage,
  type TeamToolContentRef,
} from '@/shared/contracts/teamAgent';

const status = z.enum(['ready', 'preparing', 'stopped', 'failed']);
export const employeesSchema = z.array(
  z.object({
    id: z.uuid(),
    name: z.string(),
    runtimeKind: z.string(),
    runtimeStatus: z.enum(['running', 'stopped', 'missing', 'unknown']),
    status,
    agents: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        description: z.string(),
        status,
        kind: z.enum(['main', 'assistant']),
        portraitId: z.union([z.number(), z.string()]).nullish(),
      }),
    ),
  }),
);
export type Employee = z.infer<typeof employeesSchema>[number];
export const sessionSchema = z.object({
  id: z.uuid(),
  title: z.string().optional(),
  channel: z.boolean().optional(),
  canDelete: z.boolean().optional(),
  createdAt: z.string().optional(),
  created_at: z.string().optional(),
});
export type EmployeeSession = z.infer<typeof sessionSchema>;
export const runSchema = z.object({
  requestId: z.string().min(1).max(200),
  state: z.enum(['missing', 'unknown', 'running', 'done', 'cancelled', 'busy', 'failed']),
});
const decimalId = z.string().regex(/^[1-9]\d{0,15}$/);
const decimalCursor = z.string().regex(/^(?:0|[1-9]\d{0,15})$/);
const partIndex = z.number().int().min(0).max(100_000);
const contentFields = {
  totalBytes: z.number().int().nonnegative(),
  encoding: z.enum(['text', 'json']),
};
export const partContentRefSchema = z.object({
  entryId: decimalId,
  partIndex,
  truncated: z.literal(true),
  ...contentFields,
});
export const partChunkSchema = z.object({
  entryId: decimalId,
  partIndex,
  chunk: z.string(),
  nextCursor: decimalCursor.optional(),
  done: z.boolean(),
  ...contentFields,
});
const partMeta = { partId: z.string().optional() };
const tool = {
  ...partMeta,
  type: z.literal('dynamic-tool'),
  toolCallId: z.string(),
  toolName: z.string(),
  input: z.unknown().optional(),
  inputRef: partContentRefSchema.optional(),
};
const toolResult = { outputRef: partContentRefSchema.optional() };
const toolOutput = {
  ...toolResult,
  state: z.literal('output-available'),
  output: z.unknown().optional(),
};
const toolError = { ...toolResult, state: z.literal('output-error'), errorText: z.string() };
const unnamedParts = ['step-start', 'data-image'] as const;
const namedParts = ['data-file', 'data-artifact'] as const;
const knownParts = new Set(['text', 'reasoning', 'dynamic-tool', ...unnamedParts, ...namedParts]);
const artifactPartSchema = z.object({
  ...partMeta,
  type: z.literal('data-artifact'),
  data: z.object({ name: z.string().optional() }).optional(),
});
const messagePartSchema = z.union([
  z.object({
    ...partMeta,
    type: z.enum(['text', 'reasoning']),
    text: z.string(),
    state: z.enum(['streaming', 'done']).optional(),
  }),
  z.object({ ...partMeta, type: z.enum(unnamedParts) }),
  z.object({
    ...partMeta,
    type: z.literal('data-file'),
    data: z.object({ name: z.string().optional() }).optional(),
  }),
  artifactPartSchema,
  z.object({ ...tool, state: z.literal('input-available') }),
  z.object({ ...tool, ...toolOutput }),
  z.object({ ...tool, ...toolError }),
  z
    .object({ type: z.string() })
    .refine(({ type }) => !knownParts.has(type))
    .transform(() => null),
]);
const pendingSchema = z.array(
  z.object({
    id: z.string(),
    kind: z.enum(['approval', 'clarify']),
    text: z.string(),
    requestId: z.string(),
  }),
);
const messageMetaSchema = z.object({
  createdAt: z.iso.datetime({ offset: true }).optional(),
  model: z.string().optional(),
  usage: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      totalTokens: z.number().optional(),
    })
    .optional(),
  timing: z
    .object({
      startedAt: z.iso.datetime({ offset: true }),
      completedAt: z.iso.datetime({ offset: true }).optional(),
    })
    .optional(),
});
const messageSchema = messageMetaSchema.extend({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  requestId: z.string().optional(),
  parts: z.array(messagePartSchema),
});
const liveSchema = z
  .object({
    messageId: z.string(),
    turnId: z.string(),
    stepId: z.string(),
    truncated: z.literal(true).optional(),
    parts: z.array(messagePartSchema),
  })
  .nullable();
export const chatViewSchema = z.object({
  channel: z.boolean().optional(),
  messages: z.array(messageSchema),
  queued: z.array(messageSchema).optional(),
  pending: pendingSchema,
  run: runSchema.nullable(),
  canApprove: z.boolean(),
  idempotentSubmit: z.boolean(),
  before: decimalId.optional(),
  cursor: decimalCursor.optional(),
  live: liveSchema.optional(),
});
const streamStatus = {
  streamDone: z.literal(true).optional(),
  run: runSchema.nullable().optional(),
  queued: z.array(messageSchema).optional(),
  pending: pendingSchema.optional(),
};
const resultPatch = { toolCallId: z.string() };
export const streamEventSchema = z.discriminatedUnion('type', [
  z.object({ ...streamStatus, type: z.literal('reset'), view: chatViewSchema }),
  z.object({
    ...streamStatus,
    type: z.literal('message'),
    entryId: decimalId,
    messages: z.array(messageSchema),
  }),
  z.object({
    ...streamStatus,
    type: z.literal('patch'),
    entryId: decimalId,
    messageId: z.string(),
    patches: z.array(
      z.discriminatedUnion('state', [
        z.object({ ...resultPatch, ...toolOutput }),
        z.object({ ...resultPatch, ...toolError }),
      ]),
    ),
  }),
  z.object({
    ...streamStatus,
    type: z.literal('finalize'),
    replies: z.array(
      z.object({
        messageId: z.string(),
        meta: messageMetaSchema.optional(),
        interruptOpenTools: z.literal(true).optional(),
        artifacts: z.array(artifactPartSchema).optional(),
      }),
    ),
  }),
  z.object({ ...streamStatus, type: z.literal('live'), live: liveSchema }),
  z.object({
    ...streamStatus,
    type: z.literal('live-delta'),
    stepId: z.string(),
    deltas: z.array(
      z.object({
        partIndex,
        type: z.enum(['text', 'reasoning']),
        textDelta: z.string(),
      }),
    ),
  }),
]);
export const detailSchema = z.object({
  model: z.string(),
  skills: z.array(z.object({ name: z.string(), description: z.string(), disabled: z.boolean() })),
  mcp: z.array(z.object({ name: z.string(), enabled: z.boolean() })),
});
export type EmployeeView = z.infer<typeof chatViewSchema>;
export type EmployeeChatStreamEvent = z.infer<typeof streamEventSchema>;

export function encodePartContentRef(
  ref: z.infer<typeof partContentRefSchema>,
): TeamToolContentRef {
  return {
    key: JSON.stringify([ref.entryId, ref.partIndex]),
    totalBytes: ref.totalBytes,
    encoding: ref.encoding,
  };
}

export function decodePartContentRef(ref: TeamToolContentRef): {
  entryId: string;
  partIndex: number;
} {
  try {
    const [entryId, index] = z.tuple([decimalId, partIndex]).parse(JSON.parse(ref.key));
    return { entryId, partIndex: index };
  } catch {
    throw new TeamAgentError('invalid-input');
  }
}
export function employeeAgentId(employeeId: string, agentId: string) {
  return JSON.stringify([employeeId, agentId]);
}
export function employeeTarget(id: string) {
  try {
    const [employeeId, agentId] = z.tuple([z.uuid(), z.uuid()]).parse(JSON.parse(id));
    return { employeeId, agentId };
  } catch {
    throw new TeamAgentError('invalid-input');
  }
}
export const isReady = (employee: Employee, agentId: string) =>
  ['hermes', 'astra'].includes(employee.runtimeKind) &&
  employee.status === 'ready' &&
  employee.runtimeStatus === 'running' &&
  employee.agents.some((agent) => agent.id === agentId && agent.status === 'ready');

const toolText = (value: unknown) => {
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
  return text.length > 8192 ? `${text.slice(0, 8192)}…` : text;
};

type EmployeeMessage = EmployeeView['messages'][number];
type EmployeeMessagePart = NonNullable<EmployeeMessage['parts'][number]>;
type EmployeeToolPart = Extract<EmployeeMessagePart, { type: 'dynamic-tool' }>;
const projectedMessageCache = new WeakMap<
  EmployeeMessage,
  Partial<Record<TeamMessage['status'], TeamMessage>>
>();
const projectedToolCache = new WeakMap<EmployeeToolPart, TeamMessage['tools'][number]>();

function projectToolPart(part: EmployeeToolPart): TeamMessage['tools'][number] {
  const cached = projectedToolCache.get(part);
  if (cached) return cached;
  const projected: TeamMessage['tools'][number] = {
    id: part.toolCallId,
    name: part.toolName,
    state:
      part.state === 'output-available'
        ? 'completed'
        : part.state === 'output-error'
          ? 'failed'
          : 'input-ready',
    input: toolText(part.input),
    ...(part.inputRef ? { inputRef: encodePartContentRef(part.inputRef) } : {}),
    ...(part.state === 'output-available' && (part.output !== undefined || part.outputRef)
      ? { output: toolText(part.output) }
      : part.state === 'output-error'
        ? { output: toolText(part.errorText) }
        : {}),
    ...('outputRef' in part && part.outputRef
      ? { outputRef: encodePartContentRef(part.outputRef) }
      : {}),
  };
  projectedToolCache.set(part, projected);
  return projected;
}

export function employeeView(
  view: EmployeeView,
  employee: Employee,
  agentId: string,
  session: EmployeeSession,
): TeamChatView {
  const live = view.live;
  const committed =
    live && !view.messages.some(({ id }) => id === live.messageId)
      ? [
          ...view.messages,
          {
            id: live.messageId,
            role: 'assistant' as const,
            parts: [],
            createdAt: view.messages.at(-1)?.createdAt,
          },
        ]
      : view.messages;
  let queued = view.queued ?? [];
  if (queued.length) {
    const committedIds = new Set(committed.map(({ id }) => id));
    for (const { requestId } of committed) {
      if (requestId) committedIds.add(`queued-${requestId}`);
    }
    queued = queued.filter(
      ({ id, requestId }) =>
        !committedIds.has(id) && (!requestId || !committedIds.has(`queued-${requestId}`)),
    );
  }
  const lastUser = committed.findLastIndex((message) => message.role === 'user');
  const latestAssistant =
    live?.messageId ??
    committed.findLast((message, index) => index > lastUser && message.role === 'assistant')?.id;
  const messages = [...committed, ...queued].map((message): TeamMessage => {
    const current = message.id === latestAssistant;
    const state =
      current && view.run?.state === 'running'
        ? 'streaming'
        : current && view.run?.state === 'cancelled'
          ? 'cancelled'
          : current && view.run?.state === 'failed'
            ? 'error'
            : 'success';
    const isLiveMessage = live?.messageId === message.id;
    if (!isLiveMessage) {
      const cached = projectedMessageCache.get(message)?.[state];
      if (cached) return cached;
    }
    const messageParts = isLiveMessage ? [...message.parts, ...live.parts] : message.parts;
    const tools: TeamMessage['tools'][number][] = [];
    const parts: TeamMessage['parts'][number][] = [];
    for (const [index, part] of messageParts.entries()) {
      if (!part) continue;
      const partKey = part.partId ? `${message.id}:${part.partId}` : `${message.id}:${index}`;
      if (part.type === 'text' || part.type === 'reasoning') {
        parts.push({
          id: partKey,
          type: part.type,
          text: part.text,
          state: state === 'streaming' && part.state !== 'done' ? 'streaming' : 'done',
        });
      } else if (part.type === 'dynamic-tool') {
        if (
          state === 'cancelled' &&
          part.state === 'output-error' &&
          /^(?:interrupted|<harness>\s*\[error\] Tool .+ was aborted\s*<\/harness>)$/i.test(
            part.errorText,
          )
        )
          continue;
        parts.push({ type: 'tool', id: part.toolCallId });
        tools.push(projectToolPart(part));
      } else if (part.type === 'data-image') {
        parts.push({ id: partKey, type: 'attachment-placeholder', kind: 'image' });
      } else if (part.type === 'data-file' || part.type === 'data-artifact') {
        parts.push({
          id: partKey,
          type: 'attachment-placeholder',
          kind: part.type === 'data-file' ? 'file' : 'artifact',
          ...(part.data?.name ? { name: part.data.name } : {}),
        });
      }
    }
    const timing = message.timing;
    const projected: TeamMessage = {
      id: message.id,
      ...(message.requestId ? { requestId: message.requestId } : {}),
      role: message.role,
      status: state,
      parts,
      tools,
      createdAt: message.createdAt,
      modelName: message.model,
      ...(message.usage || timing?.completedAt
        ? {
            usage: {
              ...message.usage,
              ...(timing?.completedAt
                ? {
                    durationMs: Math.max(
                      0,
                      Date.parse(timing.completedAt) - Date.parse(timing.startedAt),
                    ),
                  }
                : {}),
            },
          }
        : {}),
    };
    if (!isLiveMessage) {
      let byState = projectedMessageCache.get(message);
      if (!byState) {
        byState = {};
        projectedMessageCache.set(message, byState);
      }
      byState[state] = projected;
    }
    return projected;
  });
  const ready = isReady(employee, agentId);
  const channel = view.channel ?? session.channel;
  const canSend =
    ready &&
    (channel === false || (employee.runtimeKind === 'hermes' && channel === undefined)) &&
    view.pending.length === 0 &&
    (!view.run || ['done', 'cancelled', 'failed'].includes(view.run.state));
  const canRespond = ready && employee.runtimeKind === 'hermes' && view.canApprove;
  const readOnlyReason = canSend
    ? undefined
    : !ready
      ? 'agent-not-ready'
      : channel === true
        ? 'channel'
        : view.pending.length > 0 && !canRespond
          ? 'awaiting-response'
          : undefined;
  return {
    messages,
    run: view.run ? { id: view.run.requestId, state: view.run.state } : null,
    pending: view.pending,
    canSend,
    canStop: ready && view.run?.state === 'running',
    canRespond,
    hasOlderMessages: Boolean(view.before),
    ...(readOnlyReason ? { readOnlyReason } : {}),
  };
}
