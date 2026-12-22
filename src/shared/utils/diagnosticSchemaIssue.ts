import { TEXT_REFERENCE_FIELD_NAMES } from '@/shared/contracts/agent/textReferences';

const OPAQUE_CONTAINERS = new Set([
  'input',
  'output',
  'metadata',
  'paramValues',
  'translations',
  'raw',
]);

const KNOWN_ZOD_ISSUE_CODES = new Set([
  'invalid_type',
  'invalid_value',
  'invalid_union',
  'invalid_key',
  'invalid_element',
  'invalid_format',
  'too_small',
  'too_big',
  'unrecognized_keys',
  'not_multiple_of',
  'custom',
]);

/** Fixed structural keys from Agent durable message/turn/configuration/stats Zod schemas. */
const ALLOWED_SCHEMA_SEGMENTS = new Set([
  '_',
  'root',
  'id',
  'type',
  'kind',
  'version',
  'role',
  'status',
  'state',
  'name',
  'title',
  'text',
  'url',
  'code',
  'message',
  'reason',
  'reasonCode',
  'retryable',
  'origin',
  'layer',
  'source',
  'sourceId',
  'parts',
  'userParts',
  'retainedParts',
  'data',
  'html',
  'error',
  'failure',
  'context',
  'stats',
  'usage',
  'timing',
  'runtimeTiming',
  'spans',
  'tools',
  'approvals',
  'toolCallId',
  'parentToolCallId',
  'toolRef',
  'toolName',
  'providerName',
  'displayName',
  'capabilityId',
  'serverId',
  'rawToolName',
  'approvalId',
  'input',
  'inputPreview',
  'progress',
  'calls',
  'args',
  'output',
  'artifacts',
  'ref',
  'fileEntryId',
  'mediaType',
  'filename',
  'purpose',
  'attachmentReport',
  'metadata',
  'inferenceSnapshot',
  'model',
  'uniqueModelId',
  'providerId',
  'modelId',
  'parameters',
  'paramValues',
  'reasoningEffort',
  'imageGeneration',
  'requestId',
  'turnId',
  'userMessageId',
  'assistantMessageId',
  'parentMessageId',
  'sessionId',
  'referencedFileEntryIds',
  'hasHistoryBeforeActiveTurn',
  'hasRetainedOutput',
  'steer',
  'createdAt',
  'updatedAt',
  'startedAt',
  'completedAt',
  'endedAt',
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'noCacheTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'reasoningTokens',
  'translations',
  'raw',
  'instructions',
  'options',
  'mcpNamespaces',
  'compaction',
  'webTools',
  'webRoutes',
  'quote',
  'author',
  'hasText',
  'truncated',
  ...TEXT_REFERENCE_FIELD_NAMES,
  'skillSelections',
  'skillAction',
]);

const MAX_ISSUES = 3;
const MAX_SEGMENTS = 8;
const MAX_SUMMARY_LENGTH = 160;
const ARRAY_INDEX_SEGMENT = /^\d{1,6}$/;

/** Extract bounded, allowlisted schema paths and Zod issue codes for diagnostic logs and traces. */
export function summarizeDiagnosticZodIssues(cause: unknown): string | undefined {
  if (!cause || typeof cause !== 'object' || !('issues' in cause)) return undefined;
  const issues = (cause as { issues?: unknown }).issues;
  if (!Array.isArray(issues) || issues.length === 0) return undefined;
  const summaries: string[] = [];
  for (const issue of issues.slice(0, MAX_ISSUES)) {
    if (!issue || typeof issue !== 'object') continue;
    const { code, path } = issue as { code?: unknown; path?: unknown };
    if (typeof code !== 'string' || !KNOWN_ZOD_ISSUE_CODES.has(code)) continue;
    const segments: string[] = [];
    let opaque = false;
    if (Array.isArray(path)) {
      for (const segment of path.slice(0, MAX_SEGMENTS)) {
        if (opaque) {
          segments.push('_');
          continue;
        }
        if (typeof segment === 'number' && Number.isInteger(segment) && segment >= 0) {
          segments.push(String(segment));
          continue;
        }
        if (typeof segment === 'string' && ALLOWED_SCHEMA_SEGMENTS.has(segment)) {
          segments.push(segment);
          if (OPAQUE_CONTAINERS.has(segment)) opaque = true;
        } else {
          segments.push('_');
        }
      }
    }
    const field = segments.length > 0 ? segments.join('.') : 'root';
    summaries.push(`${field}:${code}`);
  }
  return summaries.length > 0 ? sanitizeDiagnosticSchemaIssue(summaries.join('|')) : undefined;
}

/** Validate a serialized `error.schema.issue` summary against fixed schema keys and Zod codes. */
export function sanitizeDiagnosticSchemaIssue(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SUMMARY_LENGTH) {
    return undefined;
  }
  const entries = value.split('|');
  if (entries.length === 0 || entries.length > MAX_ISSUES) return undefined;
  for (const entry of entries) {
    const colon = entry.indexOf(':');
    if (colon <= 0 || colon !== entry.lastIndexOf(':')) return undefined;
    const pathPart = entry.slice(0, colon);
    const codePart = entry.slice(colon + 1);
    if (!KNOWN_ZOD_ISSUE_CODES.has(codePart)) return undefined;
    const segments = pathPart.split('.');
    if (segments.length === 0 || segments.length > MAX_SEGMENTS) return undefined;
    let opaque = false;
    for (const segment of segments) {
      if (opaque) {
        if (segment !== '_') return undefined;
        continue;
      }
      if (ARRAY_INDEX_SEGMENT.test(segment)) continue;
      if (!ALLOWED_SCHEMA_SEGMENTS.has(segment)) return undefined;
      if (OPAQUE_CONTAINERS.has(segment)) opaque = true;
    }
  }
  return value;
}
