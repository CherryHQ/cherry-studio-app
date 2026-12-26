import type { Breadcrumb, ErrorEvent, Event, StackFrame } from '@sentry/react-native';

import policy from '../../../../modules/crash-reporting/reportingPolicy.json';

const IDENTIFIER = /^[a-zA-Z_$][a-zA-Z0-9_$.-]{0,99}$/;
// Include `?` and `#` for Hermes anonymous frames (`?anon_0_*`) and JS `#private` methods.
const SYMBOL = /^[a-zA-Z0-9_$ ?#.:<>()[\]+*~&,-]{1,200}$/;
const CANCELED_ERRORS = new Set(['AbortError', 'CanceledError', 'CancellationError']);
const CANCELED_CODES = new Set(['ABORT_ERR', 'ERR_CANCELED', 'REQUEST_CANCELLED']);
/** Ordinary network, transport, and handled business errors stay in local diagnostics only. */
const EXPECTED_ERROR_NAMES = new Set([
  'AccountError',
  'AccountsPortalError',
  'AgentProtocolError',
  'AiRequestError',
  'CloudAccessError',
  'CloudGatewayRequestError',
  'ConversationImportError',
  'DesktopAuthorizationError',
  'DesktopUnreachableError',
  'DiagnosticSessionError',
  'FileAttachmentError',
  'McpAuthorizationError',
  'ModelPullError',
  'ModelPullTimeoutError',
  'PluginError',
  'ProviderAccountError',
  'ProviderSetupError',
  'RelayAdmissionError',
  'RemoteFailureError',
  'RemoteTransportError',
  'TranslationError',
  'VoiceError',
  'WebSocketOpeningError',
]);
const EXPECTED_HTTP_KINDS = new Set(['http', 'invalid_response', 'network', 'timeout']);
const EXPECTED_AXIOS_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ERR_BAD_REQUEST',
  'ERR_BAD_RESPONSE',
  'ERR_NETWORK',
  'ETIMEDOUT',
]);
const ERROR_CODES = new Set([
  'BAD_REQUEST',
  'CONFLICT',
  'ERR_INTERNAL_SQLITE_ERROR',
  'INTERNAL_SERVER_ERROR',
  'INVALID_OPERATION',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
  'SQLITE_BUSY',
  'SQLITE_CANTOPEN',
  'SQLITE_CORRUPT',
  'SQLITE_FULL',
  'SQLITE_IOERR',
  'SQLITE_READONLY',
  'STORAGE_UNAVAILABLE',
  'VALIDATION_ERROR',
]);
const UPDATE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTEXT_FIELDS: Record<string, string[]> = {
  os: ['name', 'version', 'build', 'kernel_version'],
  device: ['family', 'model', 'model_id', 'arch', 'simulator', 'memory_size'],
  // Set by expoContextIntegration. `emergency_launch_reason` is a free-form native error message.
  ota_updates: [
    'is_enabled',
    'is_embedded_launch',
    'is_emergency_launch',
    'update_id',
    'channel',
    'runtime_version',
  ],
};
type DebugImage = NonNullable<NonNullable<ErrorEvent['debug_meta']>['images']>[number];

/** RN's global handler marks an escaping exception before forwarding it to the native bridge. */
function isUncaughtFatal(event?: Event): boolean {
  return (
    event?.level === 'fatal' &&
    event.exception?.values?.some(
      ({ mechanism }) => mechanism?.type === 'onerror' && mechanism.handled === false,
    ) === true
  );
}

export function isExpectedSentryError(error: unknown, event?: Event): boolean {
  if (!(error instanceof Error)) return false;
  if (CANCELED_ERRORS.has(error.name)) return true;
  const code = 'code' in error ? error.code : undefined;
  if (typeof code === 'string' && CANCELED_CODES.has(code)) return true;
  const httpKind = error.name === 'HttpError' && 'kind' in error ? error.kind : undefined;
  if (httpKind === 'cancelled') return true;
  // A normally handled failure can also terminate rendering. Only the JS event has its original frames.
  if (isUncaughtFatal(event)) return false;
  if (EXPECTED_ERROR_NAMES.has(error.name)) return true;
  if (typeof httpKind === 'string' && EXPECTED_HTTP_KINDS.has(httpKind)) return true;
  if (error.name === 'AxiosError' && typeof code === 'string' && EXPECTED_AXIOS_CODES.has(code)) {
    return true;
  }
  if (error.name === 'TypeError' && error.message === 'Network request failed') {
    return true;
  }
  return false;
}

export function sentryIdentifier(value: unknown): string | undefined {
  return typeof value === 'string' && IDENTIFIER.test(value) ? value : undefined;
}

function sourceFile(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const name = value.split(/[?#]/, 1)[0]?.split(/[/\\]/).pop();
  return name && /^[a-zA-Z0-9_.-]+\.(?:bundle|jsbundle|js|jsx|ts|tsx|hbc|wasm)$/.test(name)
    ? `app:///${name}`
    : undefined;
}

function sanitizeFrame(frame: StackFrame): StackFrame {
  return {
    filename: sourceFile(frame.filename),
    function: frame.function && SYMBOL.test(frame.function) ? frame.function : undefined,
    lineno: frame.lineno,
    colno: frame.colno,
    in_app: frame.in_app,
    platform: frame.platform,
    instruction_addr: frame.instruction_addr,
    addr_mode: frame.addr_mode,
    debug_id: frame.debug_id,
  };
}

export function sanitizeSentryBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category !== 'app.diagnostic' || !policy.breadcrumbCodes.includes(crumb.message ?? ''))
    return null;
  return {
    category: 'app.diagnostic',
    message: crumb.message,
    level: 'info',
    timestamp:
      typeof crumb.timestamp === 'number' && Number.isFinite(crumb.timestamp)
        ? crumb.timestamp
        : undefined,
  };
}

/** Classify known framework errors without returning any part of their message. */
function errorKind(message: string | undefined): string | undefined {
  if (!message) return undefined;
  if (message.includes('Invalid hook call')) return 'invalid_hook_call';
  if (/Rendered (?:more|fewer) hooks|change in the order of Hooks/.test(message))
    return 'hook_order';
  if (/Maximum update depth exceeded|Too many re-renders/.test(message)) return 'render_loop';
  if (message.includes('Element type is invalid')) return 'invalid_element';
  if (/Cannot find native module|TurboModuleRegistry.getEnforcing/.test(message))
    return 'native_module_missing';
  return undefined;
}

function sanitizeDebugImage(image: DebugImage): DebugImage[] {
  if (image.type === 'macho') {
    return [
      {
        type: image.type,
        debug_id: image.debug_id,
        image_addr: image.image_addr,
        image_size: image.image_size,
      },
    ];
  }
  const file = sourceFile(image.code_file);
  return file ? [{ type: image.type, debug_id: image.debug_id, code_file: file }] : [];
}

function extractAllowlistedErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const candidates: unknown[] = [error];
  if ('cause' in error) candidates.push(error.cause);
  if ('errors' in error && Array.isArray(error.errors)) candidates.push(...error.errors);
  for (const candidate of candidates) {
    if (candidate instanceof Error && 'code' in candidate) {
      const code = candidate.code;
      if (typeof code === 'string' && ERROR_CODES.has(code)) return code;
    }
  }
  return undefined;
}

/** Construct the payload from allowed fields. Free-form messages can contain complete AI responses. */
export function sanitizeSentryEvent(event: Event, originalException?: unknown): ErrorEvent | null {
  const exceptions = event.exception?.values;
  if (
    event.type !== undefined ||
    !exceptions?.length ||
    exceptions.some((error) => CANCELED_ERRORS.has(error.type ?? ''))
  ) {
    return null;
  }

  const tags: Record<string, string> = { 'event.origin': 'javascript' };
  for (const key of ['module', 'operation']) {
    const value = sentryIdentifier(event.tags?.[key]);
    if (value) tags[key] = value;
  }
  const kind = errorKind(exceptions[0]?.value);
  if (kind) tags['error.kind'] = kind;
  const code = extractAllowlistedErrorCode(originalException);
  if (code) tags['error.code'] = code;

  const contexts: ErrorEvent['contexts'] = {};
  for (const [key, fields] of Object.entries(CONTEXT_FIELDS)) {
    const context = event.contexts?.[key];
    if (context)
      contexts[key] = Object.fromEntries(
        Object.entries(context).filter(([field]) => fields.includes(field)),
      );
  }
  // Tags make OTA groups searchable; release/dist stay those of the native binary.
  const updates = contexts.ota_updates;
  if (updates) {
    if (typeof updates.update_id === 'string' && UPDATE_ID.test(updates.update_id))
      tags['ota.update_id'] = updates.update_id;
    const channel = sentryIdentifier(updates.channel);
    if (channel) tags['ota.channel'] = channel;
    if (typeof updates.is_embedded_launch === 'boolean')
      tags['ota.embedded'] = String(updates.is_embedded_launch);
  }
  const debugImages = event.debug_meta?.images?.flatMap(sanitizeDebugImage);

  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    release: event.release,
    dist: event.dist,
    environment: event.environment,
    sdk: event.sdk,
    contexts,
    tags,
    breadcrumbs: event.breadcrumbs
      ?.flatMap((crumb) => {
        const clean = sanitizeSentryBreadcrumb(crumb);
        return clean ? [clean] : [];
      })
      .slice(-policy.maxBreadcrumbs),
    exception: {
      values: exceptions.map((error) => ({
        type: sentryIdentifier(error.type) ?? 'Error',
        value: 'Error details omitted for privacy',
        stacktrace: error.stacktrace
          ? { frames: error.stacktrace.frames?.map(sanitizeFrame) }
          : undefined,
        mechanism: error.mechanism
          ? {
              type: sentryIdentifier(error.mechanism.type) ?? 'generic',
              handled: error.mechanism.handled,
              synthetic: error.mechanism.synthetic,
            }
          : undefined,
      })),
    },
    debug_meta: debugImages ? { images: debugImages } : undefined,
  };
}

/** An earlier handled error at the same position must not consume the first fatal report. */
export function sentryEventKey(event: ErrorEvent): string {
  return JSON.stringify([
    isUncaughtFatal(event),
    event.tags?.operation,
    event.exception?.values?.map((error) => [
      error.type,
      error.stacktrace?.frames?.map(({ filename, lineno, colno }) => [filename, lineno, colno]),
    ]),
  ]);
}
