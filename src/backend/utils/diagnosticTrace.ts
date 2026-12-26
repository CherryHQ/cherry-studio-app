import * as z from 'zod';

import { AgentProtocolError } from '@/shared/contracts/agent';
import { AiFailureReasonSchema, AiRequestError } from '@/shared/contracts/aiFailure';
import {
  FileAttachmentError,
  type FileAttachmentIssue,
  FileAttachmentIssueSchema,
} from '@/shared/contracts/fileAttachment';
import { PluginError } from '@/shared/contracts/plugins';
import {
  PROVIDER_ACCOUNT_ERROR_DETAILS,
  PROVIDER_ACCOUNT_ERROR_REASONS,
  ProviderAccountError,
  type ProviderAccountErrorDetail,
  type ProviderAccountErrorReason,
  readProviderAccountErrorDiagnostic,
} from '@/shared/contracts/providerAccounts';
import type { TraceContext, TraceSpanStatus } from '@/shared/data/types/trace';
import { readKnownAiFinishReason } from '@/shared/utils/aiFailure';
import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
  MAX_DIAGNOSTIC_NUMERIC_CODE,
} from '@/shared/utils/diagnosticIdentifier';
import { sanitizeDiagnosticSchemaIssue } from '@/shared/utils/diagnosticSchemaIssue';
import {
  diagnosticGatewayRequestId,
  diagnosticMessageRoles,
  diagnosticProviderCode,
  diagnosticRequestParameter,
  diagnosticResponsesRequestOption,
  readProviderErrorDiagnostics,
  RESPONSES_REQUEST_OPTION_ATTRIBUTES,
} from '@/shared/utils/providerDiagnostics';

export type TraceAttributes = Record<string, string | number | boolean | undefined>;
export type TraceEndStatus = Exclude<TraceSpanStatus, 'running'>;

/** Explicit parents keep concurrent mobile turns isolated without a global async context. */
export interface TraceSpan {
  readonly traceId: string;
  readonly spanId: string;
  startSpan(name: string, attributes?: TraceAttributes): TraceSpan | undefined;
  setAttributes(attributes: TraceAttributes): void;
  end(status: TraceEndStatus, attributes?: TraceAttributes): void;
}

/** All producer methods are best effort and must never throw into the operation being traced. */
export interface TraceRecorder {
  startTrace(
    name: string,
    context?: TraceContext,
    attributes?: TraceAttributes,
  ): TraceSpan | undefined;
  flush(): Promise<void>;
}

export type TraceDiagnosticSnapshot = {
  directoryUri: string;
  files: { name: string; uri: string; size: number }[];
  metadata: {
    capture: 'metadata';
    retention: {
      /** Absent on older snapshots whose limits applied only to the active profile. */
      scope?: 'installation';
      maxAgeMs: number;
      maxBytes: number;
      maxFiles: number;
    };
    diagnostics: TraceStorageDiagnostics;
  };
  /** The diagnostic-package owner releases its private snapshot after consuming it. */
  dispose(): void;
};

export type TraceStorageDiagnostics = {
  droppedRecords: number;
  writeFailures: number;
};

const PLUGIN_REASONS = new Set([
  'unavailable',
  'authorization',
  'access',
  'quota',
  'network',
  'request',
  'unknown-write',
  'cancelled',
  'storage',
  'requires-disconnect',
]);

const ERROR_KINDS = new Set([
  'cancelled',
  'closed',
  'http',
  'internal',
  'invalid_response',
  'network',
  'send-failed',
  'timeout',
  'websocket',
]);

/** Closed set of domain error classes whose `reason` property is a bounded enum code. */
const REASON_CODE_ERROR_NAMES = new Set([
  'CloudAccessError',
  'DesktopAuthorizationError',
  'DesktopUnreachableError',
  'DiagnosticSessionError',
  'KeepAliveInterruptionError',
  'McpAuthorizationError',
  'ModelPullError',
  'ProviderSetupError',
  'RelayAdmissionError',
  'RemoteFailureError',
  'UuRemoteError',
]);

const STRING_FAILURE_ERROR_NAMES = new Set([
  'DocumentTextError',
  'ImageTextError',
  'ManagedTextError',
]);

const MAX_TRACE_ATTRIBUTES = 32;
const MAX_CAUSE_DEPTH = 3;

const PI_COMPACTION_DECISIONS = [
  'delegate',
  'attachment_too_large',
  'context_length',
  'payload_too_large',
] as const;
export type PiCompactionDecision = (typeof PI_COMPACTION_DECISIONS)[number];
const ACCOUNT_ERROR_REASONS: ReadonlySet<string> = new Set(PROVIDER_ACCOUNT_ERROR_REASONS);
const ACCOUNT_ERROR_DETAILS: ReadonlySet<string> = new Set(PROVIDER_ACCOUNT_ERROR_DETAILS);

export function readProviderAccountErrorReason(
  value: unknown,
): ProviderAccountErrorReason | undefined {
  return typeof value === 'string' && ACCOUNT_ERROR_REASONS.has(value)
    ? (value as ProviderAccountErrorReason)
    : undefined;
}

export function readProviderAccountErrorDetail(
  value: unknown,
): ProviderAccountErrorDetail | undefined {
  return typeof value === 'string' && ACCOUNT_ERROR_DETAILS.has(value)
    ? (value as ProviderAccountErrorDetail)
    : undefined;
}

export function readAttachmentIssueCode(value: unknown): FileAttachmentIssue['code'] | undefined {
  const parsed = FileAttachmentIssueSchema.shape.code.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function readPiCompactionDecision(value: unknown): PiCompactionDecision | undefined {
  return PI_COMPACTION_DECISIONS.find((decision) => decision === value);
}

const MODEL_LIMIT_SOURCES = ['configured', 'catalog', 'unknown'] as const;
export type DiagnosticModelLimitSource = (typeof MODEL_LIMIT_SOURCES)[number];

export function readModelLimitSource(value: unknown): DiagnosticModelLimitSource | undefined {
  return MODEL_LIMIT_SOURCES.find((source) => source === value);
}

const OUTPUT_BUDGET_SOURCES = [
  'request',
  'configured',
  'catalog',
  'reservation',
  'anthropic-fallback',
  'omitted',
] as const;
export type DiagnosticOutputBudgetSource = (typeof OUTPUT_BUDGET_SOURCES)[number];

export function readOutputBudgetSource(value: unknown): DiagnosticOutputBudgetSource | undefined {
  return OUTPUT_BUDGET_SOURCES.find((source) => source === value);
}

export function readTraceByteCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export const TRACE_NUMBER_FIELDS = new Set([
  'gen_ai.model.context_window',
  'gen_ai.model.max_input_tokens',
  'gen_ai.model.max_output_tokens',
  'gen_ai.request.output_budget_tokens',
  'gen_ai.request.estimated_input_tokens',
  'gen_ai.request.message_count',
  'gen_ai.request.tool_count',
  'gen_ai.request.max_tokens',
  'agent.recovery.unbound_conversation_count',
  'agent.recovery.task_count',
  'agent.recovery.blocked_task_count',
  'agent.recovery.sleeping_task_count',
  'agent.recovery.queued_input_count',
  'agent.recovery.queued_write_count',
  'agent.recovery.placed_input_count',
]);

const UsageRequestIdSchema = z.uuidv4();

/** Single allowlist enforced symmetrically at trace capture and archive export. */
export const TRACE_FIELDS = new Set([
  ...TRACE_NUMBER_FIELDS,
  ...RESPONSES_REQUEST_OPTION_ATTRIBUTES,
  'error.type',
  'error.code',
  'error.kind',
  'error.source.type',
  'error.source.code',
  'error.provider.code',
  'error.provider.type',
  'error.provider.param',
  'error.schema.issue',
  'cherry.gateway.request_id',
  'cherry.usage.request_id',
  'error.product_reason',
  'error.origin',
  'error.retryable',
  'error.retry_scope',
  'error.category',
  'error.stage',
  'http.status_code',
  'plugin.error.reason',
  'plugin.error.code',
  'provider_account.error.reason',
  'provider_account.error.detail',
  'attachment.issue.code',
  'plugin.id',
  'plugin.auth.method',
  'plugin.stage',
  'plugin.state',
  'gen_ai.model.context_window_source',
  'gen_ai.model.max_output_tokens_source',
  'gen_ai.request.model',
  'gen_ai.request.model_omitted',
  'gen_ai.request.message_roles',
  'gen_ai.request.estimate_source',
  'gen_ai.request.output_budget_source',
  'gen_ai.request.output_context_clamped',
  'gen_ai.request.max_tokens_field',
  'gen_ai.request.payload_bytes',
  'gen_ai.provider.id',
  'gen_ai.provider.api',
  'gen_ai.response.finish_reason',
  'gen_ai.response.raw_finish_reason',
  'pi.compaction.decision',
  'pi.compaction.keep_recent_bytes',
  'mcp.server.id',
  'mcp.connection.generation',
  'mcp.connection.temporary',
  'mcp.tools_count',
  'tool.name',
  'tool.call.id',
  'tool.result.status',
  'trace.dropped_spans',
  'trace.attributes_truncated',
  'runtime.name',
  'agent.turn.status',
  'agent.queue.length',
  'agent.recovery.session_count',
  'agent.recovery.unfinished_count',
  'agent.recovery.blocked_reasons',
]);

const MAX_TOKENS_FIELDS = new Set([
  'max_tokens',
  'max_completion_tokens',
  'max_output_tokens',
  'config.maxOutputTokens',
  'omitted',
]);

export function sanitizeTraceAttributeValue(
  key: string,
  value: unknown,
): string | number | boolean | undefined {
  if (!TRACE_FIELDS.has(key)) return undefined;
  if (key === 'error.schema.issue') return sanitizeDiagnosticSchemaIssue(value);
  if (key === 'error.code' || key === 'error.source.code') {
    if (typeof value === 'number') {
      return Number.isSafeInteger(value) && Math.abs(value) <= MAX_DIAGNOSTIC_NUMERIC_CODE
        ? value
        : undefined;
    }
    return diagnosticErrorCode(value);
  }
  if (key === 'error.provider.code' || key === 'error.provider.type')
    return diagnosticProviderCode(value);
  if (key === 'error.provider.param') return diagnosticRequestParameter(value);
  if (key === 'error.kind')
    return typeof value === 'string' && ERROR_KINDS.has(value) ? value : undefined;
  if (RESPONSES_REQUEST_OPTION_ATTRIBUTES.has(key))
    return diagnosticResponsesRequestOption(key, value);
  if (key === 'cherry.usage.request_id') return UsageRequestIdSchema.safeParse(value).data;
  if (key === 'cherry.gateway.request_id') return diagnosticGatewayRequestId(value);
  if (key === 'gen_ai.request.model') return diagnosticModelIdentifier(value);
  if (key === 'gen_ai.request.message_roles') return diagnosticMessageRoles(value);
  if (key === 'gen_ai.request.model_omitted') return value === true ? true : undefined;
  if (key === 'gen_ai.response.raw_finish_reason') return readKnownAiFinishReason(value);
  if (key === 'pi.compaction.decision') return readPiCompactionDecision(value);
  if (key === 'provider_account.error.reason') return readProviderAccountErrorReason(value);
  if (key === 'provider_account.error.detail') return readProviderAccountErrorDetail(value);
  if (key === 'attachment.issue.code') return readAttachmentIssueCode(value);
  if (key === 'gen_ai.request.payload_bytes' || key === 'pi.compaction.keep_recent_bytes')
    return readTraceByteCount(value);
  if (TRACE_NUMBER_FIELDS.has(key))
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  if (key === 'error.product_reason') {
    const reason = AiFailureReasonSchema.safeParse(value);
    return reason.success ? reason.data : undefined;
  }
  if (key === 'error.retry_scope')
    return value === 'automatic' || value === 'user' ? value : undefined;
  if (key === 'gen_ai.request.estimate_source')
    return value === 'pi_estimate' || value === 'pi_usage_and_estimate' ? value : undefined;
  if (
    key === 'gen_ai.model.context_window_source' ||
    key === 'gen_ai.model.max_output_tokens_source'
  )
    return readModelLimitSource(value);
  if (key === 'gen_ai.request.output_budget_source') return readOutputBudgetSource(value);
  if (key === 'gen_ai.request.output_context_clamped')
    return typeof value === 'boolean' ? value : undefined;
  if (key === 'gen_ai.request.max_tokens_field')
    return typeof value === 'string' && MAX_TOKENS_FIELDS.has(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  return diagnosticIdentifier(value);
}

/**
 * Deterministic 4-tier priority when a span exceeds `MAX_TRACE_ATTRIBUTES`:
 * 0: failure facts and server/usage correlation IDs
 * 1: core request/model/tool/outcome identity and payload byte count
 * 2: request token budgets and message shape
 * 3: static model limits and optional Responses parameters
 */
function traceAttributePriority(key: string): number {
  if (
    key.startsWith('error.') ||
    key === 'http.status_code' ||
    key === 'cherry.gateway.request_id' ||
    key === 'cherry.usage.request_id' ||
    key.startsWith('plugin.error.') ||
    key.startsWith('provider_account.error.') ||
    key === 'attachment.issue.code' ||
    key === 'trace.dropped_spans'
  )
    return 0;
  if (
    key === 'runtime.name' ||
    key === 'gen_ai.provider.id' ||
    key === 'gen_ai.provider.api' ||
    key === 'gen_ai.request.model' ||
    key === 'gen_ai.request.model_omitted' ||
    key === 'gen_ai.request.payload_bytes' ||
    key.startsWith('gen_ai.response.') ||
    key.startsWith('pi.compaction.') ||
    key.startsWith('tool.') ||
    key.startsWith('plugin.') ||
    key.startsWith('mcp.') ||
    key.startsWith('agent.')
  )
    return 1;
  if (
    key === 'gen_ai.request.max_tokens' ||
    key === 'gen_ai.request.max_tokens_field' ||
    key === 'gen_ai.request.output_budget_tokens' ||
    key === 'gen_ai.request.output_budget_source' ||
    key === 'gen_ai.request.output_context_clamped' ||
    key === 'gen_ai.request.estimated_input_tokens' ||
    key === 'gen_ai.request.estimate_source' ||
    key === 'gen_ai.request.message_count' ||
    key === 'gen_ai.request.tool_count' ||
    key === 'gen_ai.request.message_roles'
  )
    return 2;
  return 3;
}

export function sanitizeTraceAttributes(
  attributes: TraceAttributes = {},
): Record<string, string | number | boolean> {
  const entries: [string, string | number | boolean][] = [];
  let alreadyTruncated = false;
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'trace.attributes_truncated') {
      if (value === true) alreadyTruncated = true;
      continue;
    }
    const safe = sanitizeTraceAttributeValue(key, value);
    if (safe !== undefined) entries.push([key, safe]);
  }
  const truncated = alreadyTruncated || entries.length > MAX_TRACE_ATTRIBUTES;
  const selected =
    entries.length > MAX_TRACE_ATTRIBUTES
      ? [...entries]
          .sort(([left], [right]) => traceAttributePriority(left) - traceAttributePriority(right))
          .slice(0, MAX_TRACE_ATTRIBUTES)
      : entries;
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of selected) result[key] = value;
  if (truncated) result['trace.attributes_truncated'] = true;
  return result;
}

function extractSingleErrorAttributes(error: unknown): TraceAttributes {
  if (!error || typeof error !== 'object') return {};
  const wrapper = error as Record<string, unknown>;
  const wrapperName = typeof wrapper.name === 'string' ? wrapper.name : undefined;
  const source =
    error instanceof AgentProtocolError
      ? record(error.view)!
      : error instanceof AiRequestError
        ? record(error.detail)!
        : wrapperName === 'JobExecutionError' && record(wrapper.error)
          ? record(wrapper.error)!
          : (wrapperName === 'PiCompactionError' || wrapperName === 'RuntimeCompactionError') &&
              record(wrapper.runtimeError)
            ? record(wrapper.runtimeError)!
            : wrapper;
  // Agent errors wrap the product reason and original provider facts in a failure snapshot;
  // bare AiFailureSnapshot objects can also appear directly as Error.cause.
  const failure =
    record(source.failure) ??
    (source.reasonCode !== undefined && record(source.source) ? source : undefined);
  const failureSource = record(failure?.source);
  const productReason = failure ? AiFailureReasonSchema.safeParse(failure.reasonCode) : undefined;
  const context = record(source.context) ?? record(failure?.context);
  const name = wrapperName ?? source.name ?? failureSource?.name;
  const resolvedName = typeof name === 'string' ? name : undefined;
  const origin = source.origin ?? failureSource?.layer;
  const responseBody =
    context?.responseBody ??
    (resolvedName === 'CloudGatewayRequestError' ? wrapper.body : undefined);
  const provider = readProviderErrorDiagnostics(
    responseBody,
    origin === 'provider' ? source.message : undefined,
  );
  const accountDiagnostic = readProviderAccountErrorDiagnostic(error);
  const directCode =
    typeof source.code === 'string' || typeof source.code === 'number' ? source.code : undefined;
  const stringFailureCode =
    resolvedName &&
    STRING_FAILURE_ERROR_NAMES.has(resolvedName) &&
    typeof wrapper.failure === 'string'
      ? wrapper.failure
      : undefined;
  const remoteFailureReason =
    (resolvedName === 'RemoteFailureError' || resolvedName === 'DesktopAuthorizationError') &&
    typeof record(wrapper.failure)?.reason === 'string'
      ? (record(wrapper.failure)!.reason as string)
      : undefined;
  const reasonCode =
    resolvedName && REASON_CODE_ERROR_NAMES.has(resolvedName) && typeof source.reason === 'string'
      ? source.reason
      : undefined;
  const errorKind =
    resolvedName === 'HttpError' || resolvedName === 'RemoteTransportError'
      ? wrapper.kind
      : resolvedName === 'WebSocketOpeningError'
        ? record(wrapper.failure)?.kind
        : undefined;
  const sourceCode =
    typeof failureSource?.code === 'string'
      ? failureSource.code
      : resolvedName === 'ConversationImportError' && typeof wrapper.reasonCode === 'string'
        ? wrapper.reasonCode
        : undefined;
  return {
    'error.type': resolvedName,
    'error.code': directCode ?? stringFailureCode ?? remoteFailureReason ?? reasonCode,
    'error.kind': typeof errorKind === 'string' ? errorKind : undefined,
    'error.source.code': sourceCode,
    'error.provider.code': provider.providerCode,
    'error.provider.type': provider.providerType,
    'error.provider.param': provider.parameter,
    'error.schema.issue':
      resolvedName === 'RuntimeCorruptLaneError'
        ? sanitizeDiagnosticSchemaIssue(source.schemaIssue)
        : undefined,
    'error.product_reason': productReason?.success ? productReason.data : undefined,
    'error.origin': typeof origin === 'string' ? origin : undefined,
    'error.retryable':
      typeof source.retryable === 'boolean'
        ? source.retryable
        : typeof failure?.retryable === 'boolean'
          ? failure.retryable
          : undefined,
    'cherry.gateway.request_id':
      resolvedName === 'CloudGatewayRequestError' && typeof wrapper.gatewayRequestId === 'string'
        ? wrapper.gatewayRequestId
        : undefined,
    'plugin.error.reason':
      error instanceof PluginError
        ? error.reason
        : typeof context?.pluginReason === 'string' && PLUGIN_REASONS.has(context.pluginReason)
          ? context.pluginReason
          : undefined,
    'plugin.error.code':
      typeof context?.providerCode === 'number' ? context.providerCode : undefined,
    'provider_account.error.reason':
      error instanceof ProviderAccountError ? error.reason : undefined,
    'provider_account.error.detail': accountDiagnostic?.detail,
    'attachment.issue.code':
      error instanceof AgentProtocolError
        ? error.view.attachmentIssue?.code
        : error instanceof FileAttachmentError
          ? error.issue.code
          : undefined,
    'http.status_code':
      typeof source.statusCode === 'number'
        ? source.statusCode
        : typeof source.status === 'number'
          ? source.status
          : typeof context?.statusCode === 'number'
            ? context.statusCode
            : accountDiagnostic?.statusCode,
  };
}

function nextNestedError(error: unknown): object | undefined {
  const rec = record(error);
  if (!rec) return undefined;
  const cause = record(rec.cause);
  if (cause) return cause;
  if (Array.isArray(rec.errors)) {
    for (const item of rec.errors) {
      const nested = record(item);
      if (nested) return nested;
    }
  }
  return undefined;
}

/** Error messages, causes, stacks, and response bodies can contain user content or credentials. */
export function traceErrorAttributes(error: unknown): TraceAttributes {
  try {
    if (!error || typeof error !== 'object') return {};
    const merged: TraceAttributes = { ...extractSingleErrorAttributes(error) };
    const seen = new Set<object>([error]);
    let current = nextNestedError(error);
    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth += 1) {
      if (seen.has(current)) break;
      seen.add(current);
      const nested = extractSingleErrorAttributes(current);
      const hasStructuredFacts =
        nested['error.code'] !== undefined ||
        nested['error.source.code'] !== undefined ||
        nested['error.kind'] !== undefined ||
        nested['error.product_reason'] !== undefined ||
        nested['http.status_code'] !== undefined ||
        nested['error.provider.code'] !== undefined ||
        nested['attachment.issue.code'] !== undefined ||
        nested['plugin.error.reason'] !== undefined ||
        nested['provider_account.error.reason'] !== undefined;
      if (
        merged['error.source.type'] === undefined &&
        typeof nested['error.type'] === 'string' &&
        (nested['error.type'] !== 'Error' || hasStructuredFacts)
      ) {
        merged['error.source.type'] = nested['error.type'];
      }
      if (merged['error.source.code'] === undefined) {
        const nestedCode = nested['error.code'] ?? nested['error.source.code'];
        if (nestedCode !== undefined) merged['error.source.code'] = nestedCode;
      }
      for (const [key, value] of Object.entries(nested)) {
        if (
          key === 'error.type' ||
          key === 'error.code' ||
          key === 'error.source.type' ||
          key === 'error.source.code'
        )
          continue;
        if (merged[key] === undefined && value !== undefined) merged[key] = value;
      }
      current = nextNestedError(current);
    }
    return sanitizeTraceAttributes(merged);
  } catch {
    return {};
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}
