import { AGENT_BROWSER_ERROR_CODES } from '../../../../modules/agent-browser';

export type BrowserErrorCode =
  | 'browser_isolation_unavailable'
  | 'browser_webview_unavailable'
  | 'browser_backgrounded'
  | 'browser_stopped'
  | 'browser_open_failed'
  | 'browser_interrupted'
  | 'browser_access_blocked'
  | 'browser_unavailable';

export type BrowserErrorSourceCode =
  | 'missing_multi_profile'
  | 'isolated_browsing_unavailable'
  | 'no_activity'
  | 'app_backgrounded'
  | 'webview_init_failed'
  | 'profile_init_failed'
  | 'invalid_request'
  | 'stopped_by_user'
  | 'control_changed'
  | 'browser_closed'
  | 'load_timeout'
  | 'interrupted'
  | 'capture_blocked'
  | 'capture_unavailable'
  | 'no_shareable_page'
  | 'unknown_tab'
  | 'busy'
  | 'clearing_data'
  | 'tab_limit_reached'
  | 'turn_mismatch'
  | 'invalid_url'
  | 'native_module_missing'
  | 'no_active_browser'
  | 'unknown_native_error';

const LEGACY_ISOLATION_UNAVAILABLE_PATTERN = /isolated browsing unavailable/i;
const KNOWN_NATIVE_BROWSER_ERROR_CODES = new Set<string>(Object.values(AGENT_BROWSER_ERROR_CODES));

export class BrowserRuntimeError extends Error {
  readonly code: BrowserErrorCode;
  readonly retryable: boolean;
  readonly sourceCode?: BrowserErrorSourceCode;

  constructor(
    code: BrowserErrorCode,
    message: string,
    options: {
      retryable: boolean;
      sourceCode?: BrowserErrorSourceCode;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'BrowserRuntimeError';
    this.code = code;
    this.retryable = options.retryable;
    this.sourceCode = options.sourceCode;
  }
}

function readNativeErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

function readNativeErrorMessage(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && message.length > 0 ? message : undefined;
}

function hasLegacyIsolationUnavailableMessage(error: unknown): boolean {
  const message = readNativeErrorMessage(error);
  return message !== undefined && LEGACY_ISOLATION_UNAVAILABLE_PATTERN.test(message);
}

export function isNativeIsolationUnsupportedError(error: unknown): boolean {
  const code = readNativeErrorCode(error);
  if (code === AGENT_BROWSER_ERROR_CODES.MULTI_PROFILE_UNSUPPORTED) return true;
  if (code !== undefined && KNOWN_NATIVE_BROWSER_ERROR_CODES.has(code)) return false;
  return hasLegacyIsolationUnavailableMessage(error);
}

export function classifyNativeBrowserOpenError(error: unknown): BrowserRuntimeError {
  if (error instanceof BrowserRuntimeError) return error;
  const code = readNativeErrorCode(error);
  switch (code) {
    case AGENT_BROWSER_ERROR_CODES.MULTI_PROFILE_UNSUPPORTED:
      return new BrowserRuntimeError(
        'browser_isolation_unavailable',
        'Isolated browsing requires Android System WebView Multi-Profile support.',
        { retryable: false, sourceCode: 'missing_multi_profile', cause: error },
      );
    case AGENT_BROWSER_ERROR_CODES.ACTIVITY_UNAVAILABLE:
      return new BrowserRuntimeError(
        'browser_backgrounded',
        'Browser requires an active foreground screen.',
        { retryable: true, sourceCode: 'no_activity', cause: error },
      );
    case AGENT_BROWSER_ERROR_CODES.WEBVIEW_UNAVAILABLE:
      return new BrowserRuntimeError(
        'browser_webview_unavailable',
        'Android System WebView could not be initialized.',
        { retryable: true, sourceCode: 'webview_init_failed', cause: error },
      );
    case AGENT_BROWSER_ERROR_CODES.PROFILE_INIT_FAILED:
      return new BrowserRuntimeError(
        'browser_webview_unavailable',
        'Isolated browser profile could not be initialized.',
        { retryable: false, sourceCode: 'profile_init_failed', cause: error },
      );
    case AGENT_BROWSER_ERROR_CODES.INVALID_REQUEST:
      return new BrowserRuntimeError('browser_access_blocked', 'Invalid browser open request.', {
        retryable: false,
        sourceCode: 'invalid_request',
        cause: error,
      });
    default:
      if (hasLegacyIsolationUnavailableMessage(error)) {
        return new BrowserRuntimeError(
          'browser_isolation_unavailable',
          'Isolated browsing is unavailable on this device.',
          { retryable: false, sourceCode: 'isolated_browsing_unavailable', cause: error },
        );
      }
      return new BrowserRuntimeError(
        'browser_open_failed',
        'Failed to open the built-in browser.',
        { retryable: true, sourceCode: 'unknown_native_error', cause: error },
      );
  }
}
