import { projectDiagnosticContext } from '@/backend/utils/diagnosticContext';
import {
  sanitizeTraceAttributeValue,
  TRACE_FIELDS,
  traceErrorAttributes,
} from '@/backend/utils/diagnosticTrace';
import type { DiagnosticEventContext } from '@/shared/data/types/diagnostics';
import { TraceSpanRecordSchema } from '@/shared/data/types/trace';
import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '@/shared/utils/diagnosticIdentifier';

const LOG_MESSAGES = new Set([
  'Startup stage',
  'Office stage',
  'Service promoted to startup gate',
  'Initial content did not report readiness before the startup timeout',
  'Failed to roll back database transaction; poisoning connection',
  'Skill storage reconciliation failed',
  'Uncaught JavaScript exception',
  'Unhandled promise rejection',
  'Promise rejection handled',
  'HTTP request failed.',
  'HTTP transport failed unexpectedly.',
  'Provider account HTTP request failed',
  'Failed to save image to Photos',
  'Alipay checkout failed',
  'WeChat Pay checkout failed',
  'APK update transfer failed',
  'APK installation package validation failed',
  'DeepSeek import failed',
  'DeepSeek import skipped archive entries',
  'DeepSeek import completed with skips',
  'Conversation import',
  'MCP tools() failed, reconnecting once',
  'Trace storage operation failed',
  'Device tool failed',
  'Text generation failed',
  'Agent operation failed',
  'Agent storage busy',
  'Pi working copy retirement refused',
  'Agent cancellation requested',
  'Agent listener failed',
  'Agent status listener failed',
  'Agent projection failed',
  'Agent result remains in Pi until Cherry settlement can be retried',
  'Agent reservation recovered as interrupted',
  'Agent context checkpoint skipped',
  'Agent context checkpoint rejected; replaying full history',
  'Pi durable extension failed',
  'Pi durable runtime reported a failure',
  'Pi durable usage delivery failed',
  'Pi durable task failed',
  'Pi durable task blocked',
  'Pi durable generation retry scheduled',
  'Pi durable tool execution interrupted',
  'Pi durable context compaction',
  'pump loop failed',
  'startup recovery failed',
  'job GC (terminal TTL) failed',
  'job GC (keep latest per type) failed',
  'armDelayedTimer: failed to read delayed jobs — retrying',
  'failed to force terminal state after handler timeout',
  'spawnExecute leaked past the job pipeline',
  'finalizeJob: terminal write failed — synthesizing snapshot',
  'scheduleRetry: persist failed — degrading to terminal failed',
  'Continued processing expired',
  'Continued processing state changed',
  'Continued processing retired',
  'Continued processing unavailable; using fallback',
  'Continued processing cleanup failed',
  'Background execution admission failed',
  'Background execution cleanup failed',
  'Background audio unavailable; using the finite window',
  'Background interruption cleanup failed',
  'Background activity failed to start',
  'Background activity update failed',
  'Background activity state lookup failed',
  'Background activity cleanup failed',
  'Background activity dismissal failed',
  'Live Activity lifecycle',
]);
const LOG_STRING_FIELDS = new Set([
  'code',
  'reasonCode',
  'blockedReasons',
  'operation',
  'capabilityId',
  'modelId',
  'providerId',
  'agentId',
  'sessionId',
  'turnId',
  'assistantMessageId',
  'serverId',
  'requestId',
  'toolCallId',
  'jobId',
  'jobStatus',
  'fileEntryId',
  'snapshotSlot',
  'appState',
  'taskKind',
  'extension',
  'callback',
  'serviceName',
  'requiredBy',
  'phase',
  'fromPhase',
  'toPhase',
  'outcome',
]);
const LOG_NUMBER_FIELDS = new Set([
  'status',
  'statusCode',
  'skippedEntries',
  'importedConversations',
  'skippedConversations',
  'candidateConversations',
  'extractedConversations',
  'missingAttachments',
  'durationMs',
  'retryDelayMs',
  'totalTokens',
  'byteLength',
  'messageCount',
  'writeFailures',
  'droppedRecords',
  'rejectionId',
  'leaseCount',
  'taskId',
  'entryId',
  'slot',
  'retryAttempt',
  'startupStartedAt',
  'jsEntryStartMs',
  'elapsedMs',
  'rnStartupStartMs',
  'rnRuntimeStartMs',
  'rnBundleEntryStartMs',
  'recoveryFailures',
  'admissions',
  'pendingWrites',
  'activeLive',
  'boundLanes',
  'unboundConversations',
  'unfinishedTasks',
  'blockedTasks',
  'sleepingTasks',
  'queuedInputs',
  'queuedWrites',
  'placedInputs',
]);
const LOG_BOOLEAN_FIELDS = new Set(['retryable', 'isFatal', 'blocking', 'accepting']);

function projectLogFactValue(key: string, value: unknown): string | number | boolean | undefined {
  if (LOG_STRING_FIELDS.has(key)) {
    if (key === 'modelId') return diagnosticModelIdentifier(value);
    if (key === 'code') return diagnosticErrorCode(value);
    return diagnosticIdentifier(value);
  }
  if (LOG_NUMBER_FIELDS.has(key)) {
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
    const safe = projectLogFactValue(key, value);
    if (safe !== undefined) facts[key] = safe;
  }
  // Re-project persisted facts too, so export never copies arbitrary JSON through this boundary.
  const errorFacts =
    record.capture === 'metadata' ? record.facts : traceErrorAttributes(record.error ?? record);
  if (errorFacts && typeof errorFacts === 'object') {
    for (const [key, value] of Object.entries(errorFacts)) {
      const safe = projectLogFactValue(key, value);
      if (safe !== undefined) facts[key] = safe;
    }
  }
  return {
    schemaVersion: 1,
    capture: 'metadata' as const,
    timestamp: new Date(record.timestamp).toISOString(),
    level: record.level,
    module: diagnosticIdentifier(record.module) ?? 'unknown',
    message:
      typeof record.message === 'string' && LOG_MESSAGES.has(record.message)
        ? record.message
        : record.level === 'error'
          ? 'Application error'
          : 'Application warning',
    facts,
    environment: projectDiagnosticContext(record.environment),
    repetition:
      record.capture === 'metadata'
        ? projectRepetition(record.repetition, record.timestamp)
        : undefined,
  };
}

/** Compare revalidated log context only. Unattributed events have no profile, even on local. */
export function matchesDiagnosticLogProfile(
  environment: DiagnosticEventContext | undefined,
  profileId: string,
): boolean {
  return environment?.profileId === profileId;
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
