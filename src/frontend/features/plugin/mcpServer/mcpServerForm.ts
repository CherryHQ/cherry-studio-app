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
  if (error instanceof DataApiError && error.code === ErrorCode.CONFLICT) {
    return error.details?.resource === 'McpServer' && error.details.field === 'name'
      ? 'settings.mcp.toast.nameConflict'
      : 'settings.mcp.toast.saveConflict';
  }
  return 'settings.mcp.toast.saveFailed';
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

    const record = value as {
      cause?: unknown;
      code?: unknown;
      message?: unknown;
      status?: unknown;
      statusCode?: unknown;
    };
    const status = readHttpStatus(record);
    const code =
      typeof record.code === 'string' && record.code.trim().length > 0
        ? record.code.trim()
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

    if (record.cause !== undefined) {
      visit(record.cause, depth + 1);
    }
  };

  visit(error, 0);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

/**
 * Maps an MCP error to actionable localized user-facing copy while preserving
 * underlying HTTP/transport facts instead of exposing raw `error.message`.
 */
export function describeMcpError(error: unknown, phase: McpErrorPhase): McpErrorPresentation {
  if (error instanceof McpAuthorizationError) {
    const technicalDetail = extractMcpErrorDetail(error.cause);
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
  if (phase === 'save' && error instanceof DataApiError && error.code === ErrorCode.CONFLICT) {
    return {
      summaryKey: getMcpServerSaveErrorKey(error),
    };
  }

  const technicalDetail = extractMcpErrorDetail(error);
  if (phase === 'connect' || phase === 'tools') {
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

function findHttpStatus(error: unknown, depth = 0, seen = new Set<unknown>()): number | undefined {
  if (error == null || typeof error !== 'object' || depth > 4 || seen.has(error)) return undefined;
  seen.add(error);
  const record = error as {
    cause?: unknown;
    status?: unknown;
    statusCode?: unknown;
  };
  const direct = readHttpStatus(record);
  if (direct !== undefined) return direct;
  return record.cause !== undefined ? findHttpStatus(record.cause, depth + 1, seen) : undefined;
}

function isTimeoutError(error: unknown, depth = 0, seen = new Set<unknown>()): boolean {
  if (error == null || typeof error !== 'object' || depth > 4 || seen.has(error)) return false;
  seen.add(error);
  const record = error as { cause?: unknown; code?: unknown; name?: unknown };
  if (
    record.name === 'TimeoutError' ||
    record.code === 'ETIMEDOUT' ||
    record.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    record.code === 'UND_ERR_HEADERS_TIMEOUT'
  ) {
    return true;
  }
  return record.cause !== undefined ? isTimeoutError(record.cause, depth + 1, seen) : false;
}
