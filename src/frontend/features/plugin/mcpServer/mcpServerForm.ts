import {
  McpAuthorizationError,
  McpLegacyFallbackError,
  McpRedirectError,
  type McpServerInfo,
} from '@/shared/contracts/mcp';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

export type McpServerFormValues = {
  authorization: 'headers' | 'oauth';
  clientId: string;
  endpointUrl: string;
  headers: string;
  name: string;
};

export type McpErrorPhase = 'connect' | 'load' | 'save' | 'tools';

export type McpErrorPresentation = {
  summaryKey: string;
  summaryParams?: Record<string, string>;
  technicalDetail?: string;
};

/** A user-chosen local name takes precedence over remote discovery metadata. */
export function resolveMcpServerName(
  name: string,
  serverInfo: McpServerInfo,
  fallbackName: string,
): string {
  return name.trim() || serverInfo.title?.trim() || serverInfo.name.trim() || fallbackName;
}

/** Only closed error facts decide inline copy; diagnostic messages stay private. */
export function getMcpServerSaveErrorKey(error: unknown) {
  if (error instanceof DataApiError) {
    if (error.code === ErrorCode.CONFLICT) {
      return error.details?.resource === 'McpServer' && error.details.field === 'name'
        ? 'settings.mcp.toast.nameConflict'
        : 'settings.mcp.toast.saveConflict';
    }
    if (error.code === ErrorCode.VALIDATION_ERROR) {
      return getValidationErrorKey(error.details?.fieldErrors);
    }
  }
  return 'settings.mcp.toast.saveFailed';
}

function getValidationErrorKey(fieldErrors: unknown): string {
  if (!fieldErrors || typeof fieldErrors !== 'object') return 'settings.mcp.toast.validationFailed';
  const fields = fieldErrors as Record<string, unknown>;
  if (fields.endpointUrl) return 'settings.mcp.fields.endpointUrlInvalid';
  if (fields.headers) {
    const headerMessages = Array.isArray(fields.headers) ? fields.headers : [];
    const isOAuthHeaderConflict = headerMessages.some(
      (entry) => typeof entry === 'string' && entry.toLowerCase().includes('oauth'),
    );
    return isOAuthHeaderConflict
      ? 'settings.mcp.oauth.errors.authorizationHeaderConflict'
      : 'settings.mcp.fields.headersInvalid';
  }
  if (fields.name) return 'settings.mcp.fields.nameRequired';
  return 'settings.mcp.toast.validationFailed';
}

/**
 * True when leaving the screen would discard user-entered values.
 * A blank new-server form can always dismiss without confirmation.
 */
export function hasMcpUnsavedChanges(
  form: McpServerFormValues,
  savedForm: McpServerFormValues,
  isCreating: boolean,
): boolean {
  if (isCreating) {
    return (
      form.name.trim().length > 0 ||
      form.endpointUrl.trim().length > 0 ||
      form.headers.trim().length > 0 ||
      form.clientId.trim().length > 0 ||
      form.authorization !== savedForm.authorization
    );
  }
  return (
    form.name !== savedForm.name ||
    form.endpointUrl !== savedForm.endpointUrl ||
    form.headers !== savedForm.headers ||
    form.authorization !== savedForm.authorization ||
    form.clientId !== savedForm.clientId
  );
}

/**
 * Preserves underlying HTTP status, transport code, and cause chain for structured
 * diagnostic logging instead of discarding them.
 */
export function extractMcpErrorDetail(error: unknown): string | undefined {
  const parts: string[] = [];
  const seen = new Set<unknown>();

  const pushUnique = (text: string | undefined) => {
    const trimmed = text?.trim();
    if (!trimmed || parts.includes(trimmed)) return;
    parts.push(trimmed);
  };

  const visit = (value: unknown, depth: number) => {
    if (value == null || depth > 4 || seen.has(value)) return;
    if (typeof value === 'string') {
      pushUnique(value);
      return;
    }
    if (typeof value !== 'object') return;
    seen.add(value);

    if (value instanceof McpLegacyFallbackError) {
      visit(value.negotiationError, depth + 1);
      visit(value.cause, depth + 1);
      return;
    }

    if (value instanceof McpAuthorizationError) {
      const meta = [value.stage, value.detailCode].filter(Boolean).join(' · ');
      if (meta) pushUnique(meta);
      if (value.cause !== undefined) visit(value.cause, depth + 1);
      return;
    }

    const record = value as {
      cause?: unknown;
      code?: unknown;
      details?: unknown;
      kind?: unknown;
      message?: unknown;
      status?: unknown;
      statusCode?: unknown;
    };
    const status = readHttpStatus(record);
    const code =
      typeof record.code === 'string' && record.code.trim().length > 0
        ? record.code.trim()
        : typeof record.code === 'number' && Number.isSafeInteger(record.code)
          ? String(record.code)
          : undefined;
    const message =
      typeof record.message === 'string' && record.message.trim().length > 0
        ? record.message.trim()
        : undefined;

    const prefixes: string[] = [];
    if (status !== undefined) prefixes.push(`HTTP ${status}`);
    if (code && (!message || !message.includes(code))) prefixes.push(code);

    if (prefixes.length > 0 && message) {
      pushUnique(`${prefixes.join(' · ')}: ${message}`);
    } else if (message) {
      pushUnique(message);
    } else if (prefixes.length > 0) {
      pushUnique(prefixes.join(' · '));
    }

    if (value instanceof DataApiError && record.details && typeof record.details === 'object') {
      const fieldErrors = (record.details as { fieldErrors?: unknown }).fieldErrors;
      if (fieldErrors && typeof fieldErrors === 'object') {
        const fields = Object.keys(fieldErrors as Record<string, unknown>);
        if (fields.length > 0) pushUnique(`fields: ${fields.join(', ')}`);
      }
    }

    if (record.cause !== undefined) {
      visit(record.cause, depth + 1);
    }
  };

  visit(error, 0);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

const OAUTH_DETAIL_SUMMARY_KEYS: Record<string, string> = {
  authorization_header_conflict: 'settings.mcp.oauth.errors.authorizationHeaderConflict',
  https_required: 'settings.mcp.oauth.errors.httpsRequired',
  invalid_client_metadata: 'settings.mcp.oauth.errors.invalidClientId',
  invalid_redirect_uri: 'settings.mcp.oauth.errors.redirectUriRejected',
  issuer_mismatch: 'settings.mcp.oauth.errors.issuerMismatch',
  metadata_missing: 'settings.mcp.oauth.errors.discoveryFailed',
  name_required: 'settings.mcp.fields.nameRequired',
  pkce_unsupported: 'settings.mcp.oauth.errors.pkceUnsupported',
  registration_unsupported: 'settings.mcp.oauth.errors.registrationUnsupported',
  resource_mismatch: 'settings.mcp.oauth.errors.resourceMismatch',
  unsupported_response_type: 'settings.mcp.oauth.errors.pkceUnsupported',
};

const NETWORK_ERROR_CODES = new Set([
  'CONNECTION_CLOSED',
  'EAI_AGAIN',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
]);

const TLS_ERROR_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REVOKED',
  'CERT_UNTRUSTED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

/**
 * Maps an MCP error to actionable localized user-facing copy while preserving
 * underlying HTTP/transport facts instead of exposing raw `error.message`.
 */
export function describeMcpError(error: unknown, phase: McpErrorPhase): McpErrorPresentation {
  if (error instanceof McpAuthorizationError) {
    const technicalDetail = extractMcpErrorDetail(error);
    const detailKey = error.detailCode ? OAUTH_DETAIL_SUMMARY_KEYS[error.detailCode] : undefined;
    if (detailKey) {
      return {
        summaryKey: detailKey,
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (error.code === 'network' && error.cause !== undefined) {
      if (isTimeoutError(error.cause)) {
        return {
          summaryKey: 'settings.mcp.error.timeout',
          ...(technicalDetail ? { technicalDetail } : {}),
        };
      }
      const httpStatus = findHttpStatus(error.cause);
      if (httpStatus !== undefined) {
        return {
          summaryKey: 'settings.mcp.error.httpStatus',
          summaryParams: { status: String(httpStatus) },
          ...(technicalDetail ? { technicalDetail } : {}),
        };
      }
    }
    return {
      summaryKey: `settings.mcp.oauth.errors.${error.code}`,
      ...(technicalDetail ? { technicalDetail } : {}),
    };
  }
  if (error instanceof McpRedirectError) {
    return {
      summaryKey: 'settings.mcp.toast.redirected',
      summaryParams: { url: error.location },
    };
  }
  if (error instanceof McpLegacyFallbackError) {
    const technicalDetail = extractMcpErrorDetail(error);
    return {
      summaryKey: 'settings.mcp.tools.legacyFallbackFailed',
      ...(technicalDetail ? { technicalDetail } : {}),
    };
  }
  if (
    (phase === 'save' || phase === 'connect') &&
    error instanceof DataApiError &&
    (error.code === ErrorCode.CONFLICT || error.code === ErrorCode.VALIDATION_ERROR)
  ) {
    const technicalDetail =
      error.code === ErrorCode.VALIDATION_ERROR ? extractMcpErrorDetail(error) : undefined;
    return {
      summaryKey: getMcpServerSaveErrorKey(error),
      ...(technicalDetail ? { technicalDetail } : {}),
    };
  }

  const technicalDetail = extractMcpErrorDetail(error);
  if (phase === 'connect' || phase === 'tools') {
    if (isInsufficientScopeError(error)) {
      return {
        summaryKey: 'settings.mcp.error.insufficientScope',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    const httpStatus = findHttpStatus(error);
    if (httpStatus !== undefined) {
      return {
        summaryKey: 'settings.mcp.error.httpStatus',
        summaryParams: { status: String(httpStatus) },
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (isTimeoutError(error)) {
      return {
        summaryKey: 'settings.mcp.error.timeout',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    const protocolCode = findProtocolErrorCode(error);
    if (protocolCode !== undefined) {
      return {
        summaryKey: 'settings.mcp.error.protocol',
        summaryParams: { code: String(protocolCode) },
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (isInvalidResponseError(error)) {
      return {
        summaryKey: 'settings.mcp.error.invalidResponse',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (isInvalidCatalogError(error)) {
      return {
        summaryKey: 'settings.mcp.error.invalidCatalog',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (isTlsError(error)) {
      return {
        summaryKey: 'settings.mcp.error.tls',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
    if (isNetworkError(error)) {
      return {
        summaryKey: 'settings.mcp.error.network',
        ...(technicalDetail ? { technicalDetail } : {}),
      };
    }
  }

  const summaryKey =
    phase === 'connect'
      ? 'settings.mcp.toast.connectFailed'
      : phase === 'save'
        ? getMcpServerSaveErrorKey(error)
        : phase === 'load'
          ? 'settings.mcp.detail.loadFailedDescription'
          : 'settings.mcp.tools.loadFailedDescription';

  return {
    summaryKey,
    ...(technicalDetail ? { technicalDetail } : {}),
  };
}

function readHttpStatus(value: { status?: unknown; statusCode?: unknown }): number | undefined {
  const raw =
    typeof value.status === 'number'
      ? value.status
      : typeof value.statusCode === 'number'
        ? value.statusCode
        : undefined;
  return raw !== undefined && Number.isSafeInteger(raw) && raw >= 100 && raw <= 599
    ? raw
    : undefined;
}

function walkErrorChain<T>(
  error: unknown,
  match: (record: Record<string, unknown>) => T | undefined,
  depth = 0,
  seen = new Set<unknown>(),
): T | undefined {
  if (error == null || typeof error !== 'object' || depth > 4 || seen.has(error)) return undefined;
  seen.add(error);
  const record = error as Record<string, unknown>;
  const matched = match(record);
  if (matched !== undefined) return matched;
  return record.cause !== undefined
    ? walkErrorChain(record.cause, match, depth + 1, seen)
    : undefined;
}

function findHttpStatus(error: unknown): number | undefined {
  return walkErrorChain(error, (record) => readHttpStatus(record));
}

function isTimeoutError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      record.name === 'TimeoutError' ||
      record.name === 'McpTimeoutError' ||
      record.kind === 'timeout' ||
      record.code === 'ETIMEDOUT' ||
      record.code === 'REQUEST_TIMEOUT' ||
      record.code === 'UND_ERR_CONNECT_TIMEOUT' ||
      record.code === 'UND_ERR_HEADERS_TIMEOUT'
        ? true
        : undefined,
    ) === true
  );
}

function isInsufficientScopeError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      record.name === 'InsufficientScopeError' ? true : undefined,
    ) === true
  );
}

function findProtocolErrorCode(error: unknown): number | undefined {
  return walkErrorChain(error, (record) =>
    record.name === 'ProtocolError' &&
    typeof record.code === 'number' &&
    Number.isSafeInteger(record.code)
      ? record.code
      : undefined,
  );
}

function isInvalidResponseError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      record.code === 'CLIENT_HTTP_UNEXPECTED_CONTENT' ||
      record.kind === 'invalid_response' ||
      record.name === 'SyntaxError'
        ? true
        : undefined,
    ) === true
  );
}

function isInvalidCatalogError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      record.code === 'LIST_PAGINATION_EXCEEDED' ||
      (record.name === 'McpRuntimeToolError' && record.code === 'mcp_tool_unavailable')
        ? true
        : undefined,
    ) === true
  );
}

function isTlsError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      typeof record.code === 'string' &&
      (TLS_ERROR_CODES.has(record.code) || record.code.startsWith('ERR_TLS_'))
        ? true
        : undefined,
    ) === true
  );
}

function isNetworkError(error: unknown): boolean {
  return (
    walkErrorChain(error, (record) =>
      record.kind === 'network' ||
      (typeof record.code === 'string' && NETWORK_ERROR_CODES.has(record.code))
        ? true
        : undefined,
    ) === true
  );
}
