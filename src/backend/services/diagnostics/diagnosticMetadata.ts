import { projectDiagnosticContext } from '@/backend/utils/diagnosticContext';
import {
  sanitizeTraceAttributeValue,
  TRACE_FIELDS,
  traceErrorAttributes,
} from '@/backend/utils/diagnosticTrace';
import type { DiagnosticEventContext } from '@/shared/data/types/diagnostics';
import { TraceSpanRecordSchema } from '@/shared/data/types/trace';
import { WEB_SEARCH_CAPABILITIES } from '@/shared/data/types/webSearch';
import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '@/shared/utils/diagnosticIdentifier';

import {
  ACTIVE_LOG_MESSAGES,
  LEGACY_LOG_MESSAGES,
  LEGACY_LOG_NUMBER_FIELDS,
  LOG_BOOLEAN_FIELDS,
  LOG_NUMBER_FIELDS,
  LOG_STRING_FIELDS,
} from './diagnosticLogSchema';

const ALLOWED_WEB_SEARCH_CAPABILITIES: ReadonlySet<string> = new Set(WEB_SEARCH_CAPABILITIES);

function projectLogFactValue(
  key: string,
  value: unknown,
  allowLegacyFields: boolean,
  allowWebSearchCapability: boolean,
): string | number | boolean | undefined {
  if (LOG_STRING_FIELDS.has(key)) {
    if (key === 'modelId') return diagnosticModelIdentifier(value);
    if (key === 'code') return diagnosticErrorCode(value);
    if (key === 'capability') {
      return allowWebSearchCapability &&
        typeof value === 'string' &&
        ALLOWED_WEB_SEARCH_CAPABILITIES.has(value)
        ? value
        : undefined;
    }
    return diagnosticIdentifier(value);
  }
  if (LOG_NUMBER_FIELDS.has(key) || (allowLegacyFields && LEGACY_LOG_NUMBER_FIELDS.has(key))) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }
  if (LOG_BOOLEAN_FIELDS.has(key)) {
    return typeof value === 'boolean' ? value : undefined;
  }
  if (TRACE_FIELDS.has(key)) {
    return sanitizeTraceAttributeValue(key, value);
  }
  return undefined;
}

function projectRepetition(value: unknown, timestamp: string) {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  if (
    typeof source.count !== 'number' ||
    !Number.isSafeInteger(source.count) ||
    source.count < 1 ||
    typeof source.firstSeenAt !== 'string' ||
    typeof source.lastSeenAt !== 'string'
  )
    return undefined;
  const first = Date.parse(source.firstSeenAt);
  const last = Date.parse(source.lastSeenAt);
  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first > last ||
    last !== Date.parse(timestamp)
  )
    return undefined;
  return {
    count: source.count,
    firstSeenAt: new Date(first).toISOString(),
    lastSeenAt: new Date(last).toISOString(),
  };
}

/** Drop arbitrary log messages and nested payloads before any persistent write. */
export function projectDiagnosticLog(record: Record<string, unknown>) {
  const isLifecycle =
    (record.module === 'Startup' && record.message === 'Startup stage') ||
    (record.module === 'ConversationImport' && record.message === 'Conversation import') ||
    (record.module === 'Office' && record.message === 'Office stage') ||
    (record.module === 'PiDurableObserver' && record.message === 'Pi durable context compaction') ||
    (record.module === 'DurableAgentHost' && record.message === 'Agent cancellation requested') ||
    (record.module === 'IosBackgroundExecution' &&
      (record.message === 'Continued processing expired' ||
        record.message === 'Continued processing state changed' ||
        record.message === 'Continued processing retired')) ||
    (record.module === 'LiveActivityPresenter' && record.message === 'Live Activity lifecycle');
  if (
    record.level !== 'warn' &&
    record.level !== 'error' &&
    !(record.level === 'info' && isLifecycle)
  )
    return undefined;
  if (typeof record.timestamp !== 'string' || !Number.isFinite(Date.parse(record.timestamp)))
    return undefined;
  const isPersistedMetadata = record.capture === 'metadata';
  const allowWebSearchCapability =
    record.module === 'WebSearchService' && record.message === 'Web search input failed';
  const facts: Record<string, string | number | boolean> = {};
  const context = record.context && typeof record.context === 'object' ? record.context : {};
  for (const [key, value] of Object.entries(
    Object.assign(
      {},
      context,
      ...(Array.isArray(record.data)
        ? record.data.filter((item) => item && typeof item === 'object')
        : []),
      record,
    ),
  )) {
    const safe = projectLogFactValue(key, value, isPersistedMetadata, allowWebSearchCapability);
    if (safe !== undefined) facts[key] = safe;
  }
  // Re-project persisted facts too, so export never copies arbitrary JSON through this boundary.
  const errorFacts = isPersistedMetadata
    ? record.facts
    : traceErrorAttributes(record.error ?? record);
  if (errorFacts && typeof errorFacts === 'object') {
    for (const [key, value] of Object.entries(errorFacts)) {
      const safe = projectLogFactValue(key, value, isPersistedMetadata, allowWebSearchCapability);
      if (safe !== undefined) facts[key] = safe;
    }
  }
  const allowedMessage =
    typeof record.message === 'string' &&
    (ACTIVE_LOG_MESSAGES.has(record.message) ||
      (isPersistedMetadata && LEGACY_LOG_MESSAGES.has(record.message)));
  return {
    schemaVersion: 1,
    capture: 'metadata' as const,
    timestamp: new Date(record.timestamp).toISOString(),
    level: record.level,
    module: diagnosticIdentifier(record.module) ?? 'unknown',
    message: allowedMessage
      ? (record.message as string)
      : record.level === 'error'
        ? 'Application error'
        : 'Application warning',
    facts,
    environment: projectDiagnosticContext(record.environment),
    repetition: isPersistedMetadata
      ? projectRepetition(record.repetition, record.timestamp)
      : undefined,
  };
}

/** Compare revalidated log context only. Unattributed events have no profile, even on local. */
export function matchesDiagnosticLogProfile(
  environment: DiagnosticEventContext | undefined,
  profileId: string | undefined,
): boolean {
  return profileId !== undefined && environment?.profileId === profileId;
}

/** Only the documented request metadata crosses the archive boundary. */
export function projectDiagnosticTrace(value: unknown) {
  const parsed = TraceSpanRecordSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  if (
    !/^(?:ai\.(?:turn|turn_state|queue|admission|recovery|suspend|prepare|observe|settlement|checkpoint)|pi\.(?:generate_content|execute_tool|compaction_decision)|mcp\.(?:connect|list_tools|call_tool)|plugin\.[a-z_]+)$/.test(
      record.name,
    )
  )
    return undefined;
  const attributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(record.attributes)) {
    const safe = sanitizeTraceAttributeValue(key, value);
    if (safe !== undefined) attributes[key] = safe;
  }
  return {
    ...record,
    environment: projectDiagnosticContext(record.environment),
    processId: diagnosticIdentifier(record.processId) ?? 'unknown',
    context: Object.fromEntries(
      Object.entries(record.context).flatMap(([key, value]) => {
        const safe = diagnosticIdentifier(value);
        return safe ? [[key, safe]] : [];
      }),
    ),
    attributes,
  };
}
