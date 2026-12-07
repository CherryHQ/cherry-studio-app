import { isRelayAdmissionReason } from '@/shared/contracts/relayAdmission';
import type {
  RemoteCommand,
  RemoteMessagePart,
  RemoteMessageView,
  RemoteSourceState,
} from '@/shared/contracts/remoteAgent';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { createUniqueModelId } from '@/shared/data/types/model';

import type {
  Availability,
  ConversationAction,
  ConversationFailure,
  ConversationMessage,
  ResourceRead,
  TranscriptMessage,
} from '../contracts';
import type {
  ConversationInput,
  OperationId,
  PendingRemoteSubmission,
  Submission,
  UndeliveredMessage,
} from './remoteContracts';

export function remoteConversationFailure(error: unknown): ConversationFailure {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    const message =
      'detail' in error && typeof error.detail === 'string' ? error.detail : undefined;
    if (message)
      return { ...classifyRemoteFailure(error, message), detail: { code: error.code, message } };
  }
  return classifyRemoteFailure(error);
}

function classifyRemoteFailure(error: unknown, message?: string): ConversationFailure {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'INVALID_ATTACHMENT':
    case 'ATTACHMENT_LIMIT':
      return { code: 'invalid-input', retry: 'revise-input' };
    case 'UPLOAD_CANCELLED':
      return { code: 'cancelled', retry: 'none' };
    case 'TARGET_UNAVAILABLE':
      if (message && /^Agent\b.+\bhas no model configured\.?$/i.test(message))
        return { code: 'agent-model-required', retry: 'revise-input' };
      return { code: 'target-unavailable', retry: 'revise-input' };
    case 'MODEL_UNAVAILABLE':
      return { code: 'model-unavailable', retry: 'revise-input' };
    case 'UPGRADE_REQUIRED':
      return { code: 'upgrade-required', retry: 'none' };
    case 'CLOSED':
      return { code: 'retired', retry: 'none' };
    case 'FORBIDDEN':
    case 'GRANT_REVOKED':
      return { code: 'not-authorized', retry: 'repair-source' };
    case 'UNAUTHENTICATED':
      return { code: 'needs-repair', retry: 'repair-source' };
    case 'REVISION_EXPIRED':
      return { code: 'version-expired', retry: 'read-again' };
    case 'NOT_FOUND':
      return { code: 'not-found', retry: 'read-again' };
    case 'CONFLICT':
      return { code: 'conflict', retry: 'read-again' };
    case 'IDEMPOTENCY_CONFLICT':
      return { code: 'idempotency-conflict', retry: 'none' };
    case 'RESOURCE_UNAVAILABLE':
      return { code: 'resource-unavailable', retry: 'none' };
  }
  if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')
    return { code: 'cancelled', retry: 'none' };
  if (
    code === 'CONNECTION_LOST' ||
    (error &&
      typeof error === 'object' &&
      'name' in error &&
      error.name === 'DesktopUnreachableError')
  )
    return { code: 'offline', retry: 'read-again' };
  return { code: 'internal', retry: 'none' };
}
function remoteOperationInput(
  operation: Pick<RemoteCommand, 'text' | 'attachments'>,
): ConversationInput | undefined {
  const { text, attachments } = operation;
  if (!text && !attachments?.length) return undefined;
  return {
    parts: [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(attachments ?? []).map((file) => ({
        type: 'file' as const,
        filename: file.name,
        mediaType: file.mediaType,
        fileEntryId: file.fileEntryId,
      })),
    ],
  };
}
/** A queued send or start awaiting desktop settlement; shown optimistically until it settles. */
export function pendingSubmission(
  operation: Pick<RemoteCommand, 'status' | 'text' | 'attachments' | 'userMessageId'>,
  id: OperationId,
): PendingRemoteSubmission | undefined {
  if (operation.status !== 'pending') return undefined;
  const input = remoteOperationInput(operation);
  if (!input) return undefined;
  return {
    id,
    ...(operation.userMessageId ? { userMessageId: operation.userMessageId } : {}),
    input,
  };
}
/** A final send or start outcome the user still has to resolve; resending through `action` replaces it. */
export function undeliveredMessage(
  operation: Pick<RemoteCommand, 'status' | 'text' | 'error' | 'errorMessage' | 'attachments'>,
  id: OperationId,
  action: ConversationAction<ConversationInput, Submission>,
  discard: () => void,
): UndeliveredMessage | undefined {
  const { status } = operation;
  if (status !== 'rejected' && status !== 'interrupted') return undefined;
  const input = remoteOperationInput(operation);
  if (!input) return undefined;
  return {
    id,
    input,
    state: status,
    ...(status === 'rejected' && operation.error
      ? {
          failure: remoteConversationFailure({
            code: operation.error,
            detail: operation.errorMessage,
          }),
        }
      : {}),
    resend: { availability: action.availability, execute: () => action.execute(input) },
    discard,
  };
}
export function remoteAvailability(source: RemoteSourceState, disposed: boolean): Availability {
  if (
    !disposed &&
    source.status !== 'retired' &&
    (source.reason === 'upgrade-required' || source.reason === 'unsupported-version')
  )
    return { state: 'disabled', reason: 'upgrade-required' };
  if (disposed || source.status === 'retired')
    return {
      state: 'disabled',
      reason:
        source.reason === 'needs-repair'
          ? 'needs-repair'
          : source.reason === 'not-authorized'
            ? 'not-authorized'
            : 'retired',
    };
  if (source.status === 'suspended' && source.reason === 'disconnected')
    return { state: 'disabled', reason: 'disconnected' };
  if (source.status === 'offline' || source.status === 'connecting') {
    if (isRelayAdmissionReason(source.reason)) return { state: 'disabled', reason: source.reason };
    switch (source.reason) {
      case 'no-location':
      case 'discovery-unavailable':
      case 'unreachable':
        return { state: 'disabled', reason: source.reason };
    }
  }
  return source.status === 'ready'
    ? { state: 'enabled' }
    : {
        state: 'disabled',
        reason: source.status === 'connecting' ? 'synchronizing' : source.status,
      };
}
type ConversationTool = NonNullable<ConversationMessage['tools']>[number];
/**
 * Projections keyed by remote part view. A streamed update replaces only the parts it changes, so
 * unchanged parts, and the tool list while no tool changes, keep their identity and skip rendering.
 */
export type RemoteMessageProjectionCache = {
  parts: WeakMap<
    RemoteMessagePart,
    { streaming: boolean; part: CherryMessagePart; tool?: ConversationTool }
  >;
  tools: Map<string, readonly ConversationTool[]>;
};
export const createRemoteMessageProjectionCache = (): RemoteMessageProjectionCache => ({
  parts: new WeakMap(),
  tools: new Map(),
});
function projectRemotePart(
  part: Extract<RemoteMessagePart, { kind: 'text' | 'reasoning' | 'tool' }>,
  streaming: boolean,
  resource: (value: string) => ResourceRead,
): { part: CherryMessagePart; tool?: ConversationTool } {
  if (part.kind !== 'tool')
    return { part: { type: part.kind, text: part.text, state: streaming ? 'streaming' : 'done' } };
  const base = {
    type: 'dynamic-tool' as const,
    toolCallId: part.callId,
    toolName: part.name,
    ...(part.preview ? { title: part.preview } : {}),
    input: undefined,
  };
  return {
    part:
      part.state === 'failed'
        ? { ...base, state: 'output-error', errorText: '' }
        : part.output
          ? { ...base, state: 'output-available', output: undefined }
          : {
              ...base,
              state: part.state === 'streaming' ? 'input-streaming' : 'input-available',
            },
    tool: {
      key: part.callId,
      title: part.name,
      state: part.state,
      ...(part.input ? { input: resource(part.input) } : {}),
      ...(part.output ? { output: resource(part.output) } : {}),
    },
  };
}
export function remoteMessage(
  message: RemoteMessageView,
  resource: (value: string) => ResourceRead,
  cache?: RemoteMessageProjectionCache,
): ConversationMessage {
  const parts: CherryMessagePart[] = [];
  const keys: string[] = [];
  const tools: ConversationTool[] = [];
  const attachments: NonNullable<ConversationMessage['attachments']>[number][] = [];
  for (const part of message.parts) {
    if (part.kind === 'presentation') {
      parts.push(part.part);
      keys.push(part.id);
      continue;
    }
    if (part.kind === 'file') {
      // This is an opaque desktop resource reference, never a mobile managed-file ID.
      parts.push({
        type: 'file',
        url: part.resource,
        filename: part.name,
        mediaType: part.mediaType ?? 'application/octet-stream',
      });
      keys.push(part.id);
      attachments.push({
        key: part.id,
        name: part.name,
        mediaType: part.mediaType,
        resource: resource(part.resource),
      });
      continue;
    }
    if (part.kind === 'data') continue;
    // A text part leaves streaming mode once it completes, even while its message continues.
    const streaming =
      part.kind !== 'tool' && message.state === 'streaming' && part.state === 'streaming';
    if (part.kind !== 'tool' && !part.complete && !streaming && !part.text) continue;
    let projected = cache?.parts.get(part);
    if (projected?.streaming !== streaming) {
      projected = { streaming, ...projectRemotePart(part, streaming, resource) };
      cache?.parts.set(part, projected);
    }
    // The desktop renames text parts when history commits; position keeps the rendered part.
    keys.push(part.kind === 'tool' ? part.id : `${message.id}:${part.kind}:${parts.length}`);
    parts.push(projected.part);
    if (projected.tool) tools.push(projected.tool);
  }
  const hasIncompleteContent = message.parts.some(
    (part) =>
      (part.kind === 'text' || part.kind === 'reasoning') &&
      !part.complete &&
      !(message.state === 'streaming' && part.state === 'streaming'),
  );
  let toolList: readonly ConversationTool[] = tools;
  const previousTools = cache?.tools.get(message.id);
  if (
    previousTools?.length === tools.length &&
    previousTools.every((tool, index) => tool === tools[index])
  )
    toolList = previousTools;
  else cache?.tools.set(message.id, tools);
  if (hasIncompleteContent && !message.failure) {
    parts.push({
      type: 'data-error',
      data: {
        code: 'MESSAGE_UNREADABLE',
        message: 'Content is not fully loaded',
        retryable: true,
      },
    });
    keys.push(`${message.id}:incomplete`);
  }
  if (message.failure) {
    parts.push({
      type: 'data-error',
      data: {
        code: 'EXECUTION_FAILED',
        message: message.failure.message,
        retryable: message.failure.retryable,
        ...message.failure.failure,
      },
    });
    keys.push(`${message.id}:failure`);
  }
  if (message.persistenceFailure) {
    parts.push({
      type: 'data-error',
      data: {
        code: 'PERSISTENCE_FAILED',
        message: message.persistenceFailure.message,
        retryable: false,
        ...message.persistenceFailure.failure,
      },
    });
    keys.push(`${message.id}:persistence-failure`);
  }
  return {
    key: message.id,
    state: message.state,
    completeness: message.parts.some(
      (part) => (part.kind === 'text' || part.kind === 'reasoning') && !part.complete,
    )
      ? 'partial'
      : 'complete',
    display: {
      id: message.id,
      revision: message.version,
      usage: message.usage,
      ...(message.model
        ? {
            model: {
              ...message.model,
              id: createUniqueModelId(message.model.providerId, message.model.modelId),
            },
          }
        : {}),
      role: message.role,
      status:
        message.state === 'streaming'
          ? 'pending'
          : message.state === 'cancelled'
            ? 'paused'
            : message.state,
      data: { parts, partKeys: keys },
    },
    actions: {},
    tools: toolList,
    attachments,
  };
}
export function remoteTranscriptMessage(message: RemoteMessageView): TranscriptMessage {
  const parts: TranscriptMessage['parts'] = [];
  for (const part of message.parts) {
    if (part.kind === 'text' || part.kind === 'reasoning') {
      if (!part.complete) throw new Error('Incomplete transcript content');
      parts.push({ type: part.kind, id: part.id, text: part.text, state: 'done' });
    } else if (part.kind === 'presentation') parts.push({ ...part.part, id: part.id });
    else if (part.kind === 'tool')
      parts.push({ type: 'tool-summary', id: part.id, displayName: part.name });
    else if (part.kind === 'file')
      parts.push({
        type: 'prepared-file',
        id: part.id,
        filename: part.name,
        mediaType: part.mediaType ?? 'application/octet-stream',
      });
  }
  if (message.failure)
    parts.push({
      id: `${message.id}:failure`,
      type: 'data-error',
      data: { code: 'EXECUTION_FAILED', ...message.failure },
    });
  return {
    id: message.id,
    role: message.role,
    status: message.state,
    parts,
    modelName: message.model?.name,
    revision: message.version,
    stats: null,
  };
}
