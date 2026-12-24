import { AgentProtocolError } from '@/shared/contracts/agent';
import { AiFailureReasonSchema } from '@/shared/contracts/aiFailure';
import {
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
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';
import { sanitizeDiagnosticSchemaIssue } from '@/shared/utils/diagnosticSchemaIssue';
import {
  diagnosticProviderCode,
  readProviderErrorDiagnostics,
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

const SENSITIVE_KEY =
  /authorization|cookie|credential|password|secret|api.?key|access.?token|refresh.?token|prompt|input|output|body|header/i;
const MAX_TRACE_ATTRIBUTES = 32;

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

export function sanitizeTraceAttributes(
  attributes: TraceAttributes = {},
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'pi.compaction.decision' && readPiCompactionDecision(value) === undefined) continue;
    if (
      key === 'provider_account.error.reason' &&
      readProviderAccountErrorReason(value) === undefined
    )
      continue;
    if (
      key === 'provider_account.error.detail' &&
      readProviderAccountErrorDetail(value) === undefined
    )
      continue;
    if (key === 'attachment.issue.code' && readAttachmentIssueCode(value) === undefined) continue;
    if (
      (key === 'gen_ai.request.payload_bytes' || key === 'pi.compaction.keep_recent_bytes') &&
      readTraceByteCount(value) === undefined
    )
      continue;
    let safe: string | number | boolean;
    if (
      key === 'gen_ai.model.context_window_source' ||
      key === 'gen_ai.model.max_output_tokens_source'
    ) {
      const source = readModelLimitSource(value);
      if (source === undefined) continue;
      safe = source;
    } else if (key === 'gen_ai.request.output_budget_source') {
      const source = readOutputBudgetSource(value);
      if (source === undefined) continue;
      safe = source;
    } else if (key === 'gen_ai.request.output_context_clamped') {
      if (typeof value !== 'boolean') continue;
      safe = value;
    } else {
      if (
        SENSITIVE_KEY.test(key) &&
        !(typeof value === 'number' && /tokens|count|bytes/i.test(key))
      )
        continue;
      if (typeof value === 'string') {
        const identifier =
          key === 'error.schema.issue'
            ? sanitizeDiagnosticSchemaIssue(value)
            : key === 'error.provider.code' || key === 'error.provider.type'
              ? diagnosticProviderCode(value)
              : diagnosticIdentifier(value);
        if (!identifier) continue;
        safe = identifier;
      } else if (
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      )
        safe = value;
      else continue;
    }
    if (count === MAX_TRACE_ATTRIBUTES) {
      result['trace.attributes_truncated'] = true;
      break;
    }
    result[key.slice(0, 64)] = safe;
    count += 1;
  }
  return result;
}

/** Error messages, causes, stacks, and response bodies can contain user content or credentials. */
export function traceErrorAttributes(error: unknown): TraceAttributes {
  try {
    if (!error || typeof error !== 'object') return {};
    const wrapper = error as Record<string, unknown>;
    const source = error instanceof AgentProtocolError ? record(error.view)! : wrapper;
    // Agent errors wrap the product reason and original provider facts in a failure snapshot.
    const failure = record(source.failure);
    const failureSource = record(failure?.source);
    const productReason = failure ? AiFailureReasonSchema.safeParse(failure.reasonCode) : undefined;
    const context = record(source.context) ?? record(failure?.context);
    const name = wrapper.name ?? source.name ?? failureSource?.name;
    const origin = source.origin ?? failureSource?.layer;
    const provider = readProviderErrorDiagnostics(
      context?.responseBody,
      origin === 'provider' ? source.message : undefined,
    );
    const accountDiagnostic = readProviderAccountErrorDiagnostic(error);
    return sanitizeTraceAttributes({
      'error.type': typeof name === 'string' ? name : undefined,
      'error.code':
        typeof source.code === 'string' || typeof source.code === 'number'
          ? source.code
          : undefined,
      'error.source.code': typeof failureSource?.code === 'string' ? failureSource.code : undefined,
      'error.provider.code': provider.providerCode,
      'error.provider.type': provider.providerType,
      'error.provider.param': provider.parameter,
      'error.schema.issue':
        name === 'RuntimeCorruptLaneError'
          ? sanitizeDiagnosticSchemaIssue(source.schemaIssue)
          : undefined,
      'error.product_reason': productReason?.success ? productReason.data : undefined,
      'error.origin': typeof origin === 'string' ? origin : undefined,
      'error.retryable': typeof source.retryable === 'boolean' ? source.retryable : undefined,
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
        error instanceof AgentProtocolError ? error.view.attachmentIssue?.code : undefined,
      'http.status_code':
        typeof source.statusCode === 'number'
          ? source.statusCode
          : typeof source.status === 'number'
            ? source.status
            : typeof context?.statusCode === 'number'
              ? context.statusCode
              : accountDiagnostic?.statusCode,
    });
  } catch {
    return {};
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}
