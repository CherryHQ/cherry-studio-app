import type { TextKey, Translate } from '@/frontend/i18n';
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

export type McpErrorPresentation =
  | { summaryKey: TextKey; summaryParams?: never }
  | { summaryKey: 'settings.mcp.toast.redirected'; summaryParams: { url: string } }
  | { summaryKey: 'settings.mcp.error.httpStatus'; summaryParams: { status: string } };

export function mcpErrorSummary(t: Translate, failure: McpErrorPresentation): string {
  switch (failure.summaryKey) {
    case 'settings.mcp.toast.redirected':
      return t(failure.summaryKey, failure.summaryParams);
    case 'settings.mcp.error.httpStatus':
      return t(failure.summaryKey, failure.summaryParams);
    default:
      return t(failure.summaryKey);
  }
}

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

export function getMcpErrorLogContext(error: unknown) {
  return error instanceof McpAuthorizationError
    ? {
        code: error.code,
        phase: error.stage,
        reasonCode: error.reason,
        statusCode: error.statusCode,
      }
    : { error };
}

/** User-facing copy comes from known failure categories and numeric HTTP statuses. */
export function describeMcpError(error: unknown, phase: McpErrorPhase): McpErrorPresentation {
  if (error instanceof McpAuthorizationError) {
    switch (error.reason) {
      case 'authorization_header_conflict':
        return { summaryKey: 'settings.mcp.oauth.errors.authorizationHeaderConflict' };
      case 'redirect_uri_rejected':
        return { summaryKey: 'settings.mcp.oauth.errors.redirectUriRejected' };
      case 'registration_unsupported':
        return { summaryKey: 'settings.mcp.oauth.errors.registrationUnsupported' };
      case 'timeout':
        return { summaryKey: 'settings.mcp.error.timeout' };
    }
    if (error.code === 'cancelled') return { summaryKey: 'plugins.errors.cancelled' };
    if (error.stage === 'discovery')
      return { summaryKey: 'settings.mcp.oauth.errors.discoveryFailed' };
    if (error.code === 'network' && error.statusCode !== undefined)
      return httpError(error.statusCode);
    return { summaryKey: `settings.mcp.oauth.errors.${error.code}` };
  }
  if (error instanceof McpRedirectError) {
    return {
      summaryKey: 'settings.mcp.toast.redirected',
      summaryParams: { url: error.location },
    };
  }
  if (error instanceof McpLegacyFallbackError)
    return { summaryKey: 'settings.mcp.tools.legacyFallbackFailed' };
  if (phase === 'save' || (phase === 'connect' && error instanceof DataApiError)) {
    return { summaryKey: getMcpServerSaveErrorKey(error) };
  }
  if (phase === 'connect' || phase === 'tools') {
    if (inErrorChain(error, (record) => record.name === 'InsufficientScopeError' || undefined))
      return { summaryKey: 'settings.mcp.oauth.errors.reauthorize' };
    const status = inErrorChain(error, readHttpStatus);
    if (status !== undefined) return httpError(status);
    if (inErrorChain(error, isTimeoutError)) return { summaryKey: 'settings.mcp.error.timeout' };
    if (
      inErrorChain(
        error,
        (record) =>
          record.kind === 'invalid_response' ||
          record.code === 'CLIENT_HTTP_UNEXPECTED_CONTENT' ||
          undefined,
      )
    )
      return { summaryKey: 'settings.mcp.error.invalidResponse' };
    if (inErrorChain(error, (record) => record.kind === 'network' || undefined))
      return { summaryKey: 'settings.mcp.error.network' };
  }
  return {
    summaryKey:
      phase === 'load'
        ? 'settings.mcp.detail.loadFailedDescription'
        : phase === 'tools'
          ? 'settings.mcp.tools.loadFailedDescription'
          : 'settings.mcp.toast.connectFailed',
  };
}

function httpError(status: number): McpErrorPresentation {
  return { summaryKey: 'settings.mcp.error.httpStatus', summaryParams: { status: String(status) } };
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

function inErrorChain<T>(
  error: unknown,
  match: (record: Record<string, unknown>) => T | undefined,
): T | undefined {
  for (let depth = 0; error && typeof error === 'object' && depth < 5; depth += 1) {
    const record = error as Record<string, unknown>;
    const result = match(record);
    if (result !== undefined) return result;
    error = record.cause;
  }
  return undefined;
}

function isTimeoutError(record: Record<string, unknown>) {
  return (
    record.name === 'TimeoutError' ||
    record.name === 'McpTimeoutError' ||
    record.kind === 'timeout' ||
    record.code === 'ETIMEDOUT' ||
    record.code === 'REQUEST_TIMEOUT' ||
    record.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    record.code === 'UND_ERR_HEADERS_TIMEOUT' ||
    undefined
  );
}
