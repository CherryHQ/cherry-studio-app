import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker';

import type {
  RuntimeError,
  RuntimeJsonValue,
  RuntimeTool,
  RuntimeToolCall,
  RuntimeToolRef,
  RuntimeToolResult,
} from '@/backend/ai/agent';
import { raceAbort } from '@/backend/utils/raceAbort';
import { projectMcpModelContent } from '@/shared/contracts/mcpContent';
import type { PluginErrorReason } from '@/shared/contracts/plugins';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { fnv1a32 } from '@/shared/utils/fnv1a';

import type { TraceRecorder } from '../observability';
import { endMcpTrace } from './endMcpTrace';

export const MCP_TOOL_CALL_TIMEOUT_MS = 60 * 1000;
export const MCP_TOOL_RESULT_MAX_BYTES = 256 * 1024;

const logger = loggerService.withContext('mcpRuntimeAdapter');
const MCP_PROVIDER_NAME_MAX_LENGTH = 63;
const MCP_RESULT_PREVIEW_MAX_BYTES = 8 * 1024;
const MCP_RESULT_PREVIEW_MAX_DEPTH = 5;
const MCP_RESULT_PREVIEW_MAX_ENTRIES = 12;
const MCP_RESULT_PREVIEW_MAX_STRING_BYTES = 512;
const UTF8_ENCODER = new TextEncoder();

export type McpExecutableToolDescriptor = {
  connectionKey?: string;
  /** Secret-free settings fingerprint pinning durable approvals and recovery to one connection. */
  executionSettingsKey?: string;
  app?: import('@/shared/contracts/mcpApp').McpAppReference;
  serverId: string;
  /** Bundled identity from the server record, never inferred from remote descriptions or names. */
  pluginId?: string;
  rawToolName: string;
  displayName: string;
  description: string;
  inputSchema: RuntimeJsonValue;
  /**
   * What a failure after transmission means. `read`: repeating the call is harmless, from
   * bundled policy or a remote read-only or idempotent annotation. `write`: a bundled write.
   * Absent: the remote server declared nothing, so the outcome is unknown.
   */
  effect?: 'read' | 'write';
  /** A remote server's read-only annotation, the only remote hint parallel answers rely on. */
  readOnlyHint?: true;
  /**
   * The endpoint this catalog was discovered against. Execution is pinned to
   * it: editing the server row must fail the frozen tool as unavailable, never
   * silently retarget the approved call to a new remote authority.
   */
  endpointUrl: string | null;
  /**
   * Monotonic identity of the catalog that produced this descriptor. It is
   * replaced when the server is invalidated, never by a transport reconnect for
   * the same configuration, so a frozen tool stays callable across a reconnect.
   */
  generation: number;
};

export type McpRuntimeToolSelection = {
  workspaceFolderId?: string | null;
  readOnly?: boolean;
  descriptor: McpExecutableToolDescriptor;
  approval: 'ask' | 'deny';
};

/** An image the importer saved as a managed file, with the bytes for the current request. */
export type McpRetainedImage = { data: string; mediaType: string; fileEntryId: string };

/** What an invocation reports back while it runs. */
export type McpInvocationProgress = {
  /** The request is about to leave the device; a later failure no longer proves it did not run. */
  sent(): void;
  /** Human consent is in progress, which pauses the active network budget. */
  waiting(active: boolean): void;
};

/** Frozen connection identity and tool constraint rechecked immediately before sending a call. */
export type McpToolInvocationSnapshot = Pick<
  McpExecutableToolDescriptor,
  'endpointUrl' | 'generation' | 'readOnlyHint'
>;

export type McpToolInvocationCapability = {
  traces?: TraceRecorder;
  storeResult?(
    result: unknown,
    signal: AbortSignal,
    workspaceFolderId?: string | null,
    options?: { readOnly?: boolean },
  ): Promise<{
    value: unknown;
    artifacts: import('../agent/runtime/types').RuntimeArtifact[];
    images?: McpRetainedImage[];
    /** Managed file holding model text that exceeded the model budget. */
    fullTextFileEntryId?: string;
  }>;
  invoke(
    ref: Extract<RuntimeToolRef, { source: 'mcp' }>,
    input: RuntimeJsonValue,
    signal: AbortSignal,
    discovered: McpToolInvocationSnapshot,
    progress: McpInvocationProgress,
  ): Promise<unknown>;
};

type McpRuntimeToolErrorCode =
  | 'mcp_tool_cancelled'
  | 'mcp_tool_call_failed'
  | 'mcp_tool_input_invalid'
  | 'mcp_tool_outcome_unknown'
  | 'mcp_tool_result_invalid'
  | 'mcp_tool_timeout'
  | 'mcp_tool_write_outcome_unknown'
  | 'mcp_tool_unavailable';

/** Stable, secret-free failure surface consumed by the Runtime adapter. */
export class McpRuntimeToolError extends Error implements RuntimeError {
  readonly code: McpRuntimeToolErrorCode;
  readonly retryable: boolean;

  constructor(
    code: McpRuntimeToolErrorCode,
    message: string,
    retryable: boolean,
    public readonly context?: {
      pluginReason: PluginErrorReason;
      statusCode?: number;
      providerCode?: number;
    },
  ) {
    super(message);
    this.name = 'McpRuntimeToolError';
    this.code = code;
    this.retryable = retryable;
    // Native stacks can contain endpoints, headers, or other private transport details.
    this.stack = undefined;
  }
}

export function createMcpProviderName(ref: Extract<RuntimeToolRef, { source: 'mcp' }>): string {
  const identity = `${ref.source}\0${ref.serverId}\0${ref.rawToolName}`;
  const digest = fnv1a32(identity).toString(36).padStart(7, '0');
  const readableName =
    ref.rawToolName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool';
  const prefix = 'mcp_';
  const readableLimit = MCP_PROVIDER_NAME_MAX_LENGTH - prefix.length - digest.length - 1;

  return `${prefix}${readableName.slice(0, readableLimit)}_${digest}`;
}

type JsonObject = Record<string, RuntimeJsonValue>;

function isPlainJsonObject(value: unknown): value is JsonObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    isRuntimeJsonValue(value)
  );
}

/** Only malformed roots prevent discovery. Keep the original schema for the model. */
export function prepareMcpInputSchema(value: unknown): JsonObject {
  if (!isPlainJsonObject(value)) throw invalidSchemaError();
  const { type } = value;
  if (
    (typeof type === 'string' && type !== 'object') ||
    (Array.isArray(type) && !type.includes('object'))
  )
    throw invalidSchemaError();
  return JSON.parse(JSON.stringify(value));
}

// The validator annotates its schema. Copy it and translate OpenAPI nullable only on schema nodes.
function validatorSchema(value: RuntimeJsonValue, isMap = false): RuntimeJsonValue {
  if (Array.isArray(value)) return value.map((item) => validatorSchema(item));
  if (value === null || typeof value !== 'object') return value;
  const copy = Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (!isMap && ['enum', 'const', 'default', 'examples'].includes(key)) return [key, child];
      const childIsMap =
        !isMap &&
        [
          '$defs',
          'definitions',
          'properties',
          'patternProperties',
          'dependentSchemas',
          'dependencies',
        ].includes(key);
      return [key, validatorSchema(child, childIsMap)];
    }),
  );
  if (isMap || copy.nullable !== true) return copy;
  delete copy.nullable;
  return { anyOf: [copy, { type: 'null' }] };
}

export function compileMcpInputSchema(schema: JsonObject): (input: unknown) => boolean {
  const draft =
    typeof schema.$schema === 'string' && /draft-0[67]/.test(schema.$schema) ? '7' : '2020-12';
  try {
    const validator = new CfWorkerJsonSchemaValidator({ draft }).getValidator(
      validatorSchema(schema) as JsonObject,
    );
    return (input) => {
      if (!isPlainJsonObject(input)) return false;
      try {
        return validator(input).valid;
      } catch {
        logger.warn('MCP input validation failed. Deferring validation to the server.');
        return true;
      }
    };
  } catch {
    logger.warn('Could not compile MCP input schema. Deferring validation to the server.');
    return isPlainJsonObject;
  }
}

/**
 * Adapt selected MCP descriptors into process-local Runtime tools.
 * The callback owns the compiled validator, stable ref, invocation port, and optional diagnostics.
 */
export function createMcpRuntimeTools(
  selections: readonly McpRuntimeToolSelection[],
  capability: McpToolInvocationCapability,
): RuntimeTool[] {
  const identities = new Set<string>();
  const providerNames = new Set<string>();
  const invoke = capability.invoke.bind(capability);

  return selections.map(({ approval, descriptor, readOnly, workspaceFolderId }) => {
    if (
      !descriptor.serverId ||
      !descriptor.rawToolName ||
      (descriptor.endpointUrl !== null && !descriptor.endpointUrl) ||
      !Number.isSafeInteger(descriptor.generation) ||
      descriptor.generation < 0
    ) {
      throw new McpRuntimeToolError(
        'mcp_tool_unavailable',
        'The MCP tool catalog contains an invalid tool identity.',
        false,
      );
    }
    const ref = {
      source: 'mcp',
      serverId: descriptor.serverId,
      rawToolName: descriptor.rawToolName,
    } as const;
    const identity = `${ref.source}\0${ref.serverId}\0${ref.rawToolName}`;
    if (identities.has(identity)) {
      throw new McpRuntimeToolError(
        'mcp_tool_unavailable',
        'The MCP tool catalog contains a duplicate tool identity.',
        false,
      );
    }
    identities.add(identity);

    const providerName = createMcpProviderName(ref);
    if (providerNames.has(providerName)) {
      throw new McpRuntimeToolError(
        'mcp_tool_unavailable',
        'The MCP tool catalog contains a provider name collision.',
        false,
      );
    }
    providerNames.add(providerName);

    const inputSchema = prepareMcpInputSchema(descriptor.inputSchema);
    const inputValidator = compileMcpInputSchema(inputSchema);
    const effect = descriptor.effect;
    // A bundled plugin's policy declares reads and writes. A remote server can only hint a
    // read, which lets parallel answers run the tool under the Agent's own approval mode.
    const toolEffect = descriptor.pluginId ? effect : descriptor.readOnlyHint && 'read';
    const discovered: McpToolInvocationSnapshot = {
      endpointUrl: descriptor.endpointUrl,
      generation: descriptor.generation,
      ...(descriptor.readOnlyHint ? { readOnlyHint: true } : {}),
    };
    const executionSettingsKey =
      descriptor.executionSettingsKey ??
      descriptor.connectionKey ??
      (descriptor.endpointUrl !== null
        ? `endpoint:${fnv1a32(descriptor.endpointUrl).toString(36)}`
        : descriptor.pluginId
          ? `builtin:${descriptor.pluginId}`
          : undefined);

    return {
      approval,
      deferred: true,
      description: descriptor.description,
      displayName: descriptor.displayName,
      ...(executionSettingsKey ? { executionSettingsKey } : {}),
      execute: (call) =>
        executeMcpRuntimeTool({
          call,
          readOnly,
          workspaceFolderId,
          app: descriptor.app,
          connectionKey: descriptor.connectionKey,
          pluginId: descriptor.pluginId,
          effect,
          discovered,
          inputValidator,
          invoke,
          storeResult: capability.storeResult,
          ref,
          traces: capability.traces,
        }),
      inputSchema,
      providerName,
      ref,
      ...(toolEffect ? { effect: toolEffect } : {}),
    };
  });
}

async function executeMcpRuntimeTool(input: {
  readOnly?: boolean;
  workspaceFolderId?: string | null;
  connectionKey?: string;
  call: RuntimeToolCall;
  app?: McpExecutableToolDescriptor['app'];
  pluginId?: string;
  effect: McpExecutableToolDescriptor['effect'];
  discovered: McpToolInvocationSnapshot;
  inputValidator: (input: RuntimeJsonValue) => boolean;
  invoke: McpToolInvocationCapability['invoke'];
  storeResult?: McpToolInvocationCapability['storeResult'];
  ref: Extract<RuntimeToolRef, { source: 'mcp' }>;
  traces?: TraceRecorder;
}) {
  const { call } = input;
  const trace = input.traces?.startTrace('mcp.call_tool', undefined, {
    'mcp.server.id': input.ref.serverId,
    'plugin.id': input.pluginId,
    'mcp.connection.generation': input.discovered.generation,
    'tool.name': input.ref.rawToolName,
    'tool.call.id': call.toolCallId,
  });
  let bound: BoundedSignal | undefined;
  let sent = false;
  const incomplete = () =>
    incompleteCallError({
      cancelled: call.signal.aborted,
      effect: input.effect,
      sent,
      timedOut: bound?.didTimeout() ?? false,
    });
  try {
    if (call.signal.aborted) throw cancelledError();
    if (!input.inputValidator(call.input)) {
      throw new McpRuntimeToolError(
        'mcp_tool_input_invalid',
        'The MCP tool input did not match its JSON Schema.',
        false,
      );
    }
    bound = createBoundedSignal(MCP_TOOL_CALL_TIMEOUT_MS, call.signal);
    const remoteResult = await raceAbort(
      input.invoke(input.ref, call.input, bound.signal, input.discovered, {
        sent: () => {
          sent = true;
        },
        waiting: (active) => bound?.setPaused(active),
      }),
      bound.signal,
    );
    if (bound.didTimeout() || call.signal.aborted) throw incomplete();

    const stored: {
      value: unknown;
      artifacts: RuntimeToolResult['artifacts'];
      images?: McpRetainedImage[];
      fullTextFileEntryId?: string;
    } = (await input.storeResult?.(
      remoteResult,
      call.signal,
      input.workspaceFolderId,
      input.readOnly ? { readOnly: true } : undefined,
    )) ?? {
      value: remoteResult,
      artifacts: [],
    };
    const value = projectMcpResult(stored.value);
    const isToolError =
      remoteResult !== null &&
      typeof remoteResult === 'object' &&
      'isError' in remoteResult &&
      remoteResult.isError === true;
    trace?.end(
      isToolError ? 'error' : 'ok',
      isToolError ? { 'error.category': 'tool_result' } : undefined,
    );
    return {
      artifacts: stored.artifacts,
      value,
      modelContent: projectMcpModelContent(
        remoteResult,
        stored.fullTextFileEntryId
          ? `Full text: read_file with file_entry_id ${stored.fullTextFileEntryId}, paging with start_line and limit.`
          : undefined,
      ).flatMap((block): NonNullable<RuntimeToolResult['modelContent']> => {
        if (block.type === 'text') return [block];
        const image = stored.images?.find(
          (item) => item.data === block.data && item.mediaType === block.mimeType,
        );
        return image
          ? [{ type: 'image', fileEntryId: image.fileEntryId, mimeType: block.mimeType }]
          : [
              {
                type: 'text',
                text: input.readOnly
                  ? '[MCP image omitted in read-only mode]'
                  : '[MCP image could not be retained as a managed attachment]',
              },
            ];
      }),
      ...(stored.images?.length ? { modelImages: stored.images } : {}),
      ...(input.app ? { mcpApp: input.app } : {}),
      ...(input.connectionKey
        ? { mcpSource: { serverId: input.ref.serverId, connectionKey: input.connectionKey } }
        : {}),
    };
  } catch (error) {
    endMcpTrace(trace, error, call.signal, bound?.didTimeout());
    // Preserve classified failures, including rejections before transmission.
    if (error instanceof McpRuntimeToolError) {
      throw error;
    }
    throw incomplete();
  } finally {
    bound?.done();
  }
}

function projectMcpResult(value: unknown): RuntimeJsonValue {
  let serialized: string | undefined;
  let projected: RuntimeJsonValue;
  try {
    serialized = JSON.stringify(value);
    projected = serialized === undefined ? null : (JSON.parse(serialized) as RuntimeJsonValue);
  } catch {
    throw new McpRuntimeToolError(
      'mcp_tool_result_invalid',
      'The MCP tool returned a non-JSON result.',
      false,
    );
  }

  const originalByteSize = utf8Size(serialized ?? 'null');
  if (originalByteSize <= MCP_TOOL_RESULT_MAX_BYTES) {
    return projected;
  }

  let preview = createBoundedPreview(projected, 0);
  if (utf8Size(JSON.stringify(preview)) > MCP_RESULT_PREVIEW_MAX_BYTES) {
    preview = '[MCP result preview omitted]';
  }

  return { originalByteSize, preview, truncated: true };
}

function createBoundedPreview(value: RuntimeJsonValue, depth: number): RuntimeJsonValue {
  if (typeof value === 'string') {
    const byteSize = utf8Size(value);
    if (isLikelyBinaryString(value)) {
      return `[binary string omitted: ${byteSize} bytes]`;
    }
    if (byteSize > MCP_RESULT_PREVIEW_MAX_STRING_BYTES) {
      return `${truncateUtf8(value, MCP_RESULT_PREVIEW_MAX_STRING_BYTES)}…`;
    }
    return value;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (depth >= MCP_RESULT_PREVIEW_MAX_DEPTH) {
    return '[nested value omitted]';
  }
  if (Array.isArray(value)) {
    const preview = value
      .slice(0, MCP_RESULT_PREVIEW_MAX_ENTRIES)
      .map((item) => createBoundedPreview(item, depth + 1));
    if (value.length > MCP_RESULT_PREVIEW_MAX_ENTRIES) {
      preview.push(`[${value.length - MCP_RESULT_PREVIEW_MAX_ENTRIES} more items omitted]`);
    }
    return preview;
  }

  const entries = Object.entries(value);
  const preview = Object.fromEntries(
    entries
      .slice(0, MCP_RESULT_PREVIEW_MAX_ENTRIES)
      .map(([key, item]) => [key, createBoundedPreview(item, depth + 1)]),
  );
  if (entries.length > MCP_RESULT_PREVIEW_MAX_ENTRIES) {
    preview._omitted = `${entries.length - MCP_RESULT_PREVIEW_MAX_ENTRIES} more fields`;
  }
  return preview;
}

function isLikelyBinaryString(value: string): boolean {
  if (value.startsWith('data:')) {
    return true;
  }
  return value.length >= 256 && value.length % 4 === 0 && /^[a-zA-Z0-9+/=_-]+$/.test(value);
}

function truncateUtf8(value: string, maxBytes: number): string {
  let result = '';
  let byteSize = 0;
  for (const character of value) {
    const characterBytes = utf8Size(character);
    if (byteSize + characterBytes > maxBytes) {
      break;
    }
    result += character;
    byteSize += characterBytes;
  }
  return result;
}

function utf8Size(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

function isRuntimeJsonValue(value: unknown): value is RuntimeJsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isRuntimeJsonValue);
  }
  if (typeof value !== 'object') {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  return Object.values(value).every(isRuntimeJsonValue);
}

function invalidSchemaError(): McpRuntimeToolError {
  return new McpRuntimeToolError(
    'mcp_tool_unavailable',
    'The MCP tool has an invalid JSON Schema.',
    false,
  );
}

function cancelledError(): McpRuntimeToolError {
  return new McpRuntimeToolError('mcp_tool_cancelled', 'The MCP tool call was cancelled.', false);
}

function timeoutError(): McpRuntimeToolError {
  return new McpRuntimeToolError('mcp_tool_timeout', 'The MCP tool call timed out.', true);
}

/**
 * A call that ended without a classified result. Before transmission, or for a call that is
 * harmless to repeat, the failure is exact. After transmission the SDK may still fail while
 * reading the body, or this boundary may time out before invoke() settles; neither proves
 * the service did nothing.
 */
export function incompleteCallError(call: {
  cancelled: boolean;
  effect: McpExecutableToolDescriptor['effect'];
  sent: boolean;
  timedOut: boolean;
}): McpRuntimeToolError {
  if (!call.sent || call.effect === 'read') {
    if (call.timedOut) return timeoutError();
    if (call.cancelled) return cancelledError();
    return new McpRuntimeToolError('mcp_tool_call_failed', 'The MCP tool call failed.', true);
  }
  if (call.effect === 'write') return unknownWriteError();
  // Cancellation stops local waiting; an undeclared remote effect may already have happened.
  return new McpRuntimeToolError(
    'mcp_tool_outcome_unknown',
    'The MCP tool call did not complete, so its outcome is unknown. Retry only if repeating it is harmless; otherwise check the service first.',
    false,
  );
}

function unknownWriteError(): McpRuntimeToolError {
  return new McpRuntimeToolError(
    'mcp_tool_write_outcome_unknown',
    'The write outcome could not be confirmed. Check the service before retrying.',
    false,
  );
}

export type BoundedSignal = {
  setPaused: (active: boolean) => void;
  didTimeout: () => boolean;
  done: () => void;
  signal: AbortSignal;
};

/** Compose one timer with upstream AbortSignals using Expo's patched AbortSignal.any. */
export function createBoundedSignal(
  timeoutMs: number,
  ...upstream: readonly AbortSignal[]
): BoundedSignal {
  const timeoutController = new AbortController();
  let timedOut = false;
  let remaining = timeoutMs;
  let started = Date.now();
  let handle: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  let pauseDepth = 0;
  const start = () => {
    started = Date.now();
    handle = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, remaining);
  };
  start();

  return {
    didTimeout: () => timedOut,
    setPaused(active) {
      if (finished || timedOut) return;
      // A modern input-required round can ask several questions concurrently.
      pauseDepth = active ? pauseDepth + 1 : Math.max(0, pauseDepth - 1);
      if (pauseDepth > 0 && handle !== undefined) {
        clearTimeout(handle);
        handle = undefined;
        remaining = Math.max(0, remaining - (Date.now() - started));
      } else if (pauseDepth === 0 && handle === undefined) start();
    },
    done: () => {
      finished = true;
      clearTimeout(handle);
    },
    signal:
      upstream.length === 0
        ? timeoutController.signal
        : AbortSignal.any([timeoutController.signal, ...upstream]),
  };
}
