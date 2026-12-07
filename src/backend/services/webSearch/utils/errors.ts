import { isWebSearchError } from '@cherrystudio/web-search';

import { HttpError } from '@/backend/services/http';
import type { WebSearchFailure } from '@/shared/data/types/webSearch';

import { WebSearchConfigError } from '../WebSearchConfigError';

function findCauseHttpError(error: unknown): HttpError | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    if (current instanceof HttpError) return current;
    current = 'cause' in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return undefined;
}

/** Keep useful diagnostics without passing native errors or stack traces into tool results. */
export function toWebSearchFailure(input: string, error: unknown): WebSearchFailure {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const baseMessage = rawMessage
    .split(/\n\s+at\s+/)[0]
    .trim()
    .slice(0, 1_000);
  const sharedError = isWebSearchError(error) ? error : undefined;
  let kind: WebSearchFailure['kind'] = 'unknown';
  if (sharedError) {
    if (sharedError.kind !== 'cancelled') kind = sharedError.kind;
  } else if (error instanceof WebSearchConfigError) {
    kind = 'configuration';
  } else if (error instanceof HttpError) {
    if (error.kind !== 'internal' && error.kind !== 'cancelled') kind = error.kind;
  } else if (error instanceof Error && error.name === 'TimeoutError') {
    kind = 'timeout';
  } else if (
    /(?:connection (?:error|failed|reset)|network request failed|fetch failed|socket hang up)/i.test(
      baseMessage,
    )
  ) {
    kind = 'network';
  }
  const causeHttpError =
    sharedError?.kind === 'network' &&
    !sharedError.providerCode &&
    sharedError.code === 'network_error'
      ? findCauseHttpError(sharedError)
      : undefined;
  const resetHttpError = causeHttpError?.code === 'CONNECTION_RESET' ? causeHttpError : undefined;
  const message =
    resetHttpError && !baseMessage.includes(resetHttpError.message)
      ? `${baseMessage}: ${resetHttpError.message}`.slice(0, 1_000)
      : baseMessage;
  const code =
    resetHttpError?.code ??
    (sharedError
      ? (sharedError.providerCode ?? sharedError.code)
      : error instanceof HttpError || error instanceof WebSearchConfigError
        ? error.code
        : undefined);
  const status = sharedError?.status ?? (error instanceof HttpError ? error.status : undefined);
  return {
    input,
    kind,
    message,
    ...(code ? { code: code.slice(0, 128) } : {}),
    ...(status !== undefined ? { status } : {}),
  };
}

export function isAbortError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name: string }).name === 'AbortError'
  );
}
