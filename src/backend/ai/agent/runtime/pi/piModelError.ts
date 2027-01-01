import type { AssistantMessage } from '@earendil-works/pi-ai';

import { normalizeAiError, normalizeAiErrorSource } from '@/backend/utils/normalizeAiError';
import { classifyAiFailureReason } from '@/shared/utils/aiFailure';

import type { RuntimeError } from '../types';
import { isPiNonStreamingError } from './piNonStreamingFetch';

function applyContentFilterRetryPolicy(error: RuntimeError): RuntimeError {
  return error.retryable && classifyAiFailureReason(error) === 'content_filter'
    ? { ...error, retryable: false }
    : error;
}

function piErrorSource(message: AssistantMessage, preferDiagnosticMessage = false) {
  if (message.stopReason !== 'error') return undefined;
  const diagnostic = message.diagnostics?.findLast(
    (entry) =>
      entry.type === 'pi_messages_response_failure' || entry.type === 'provider_response_failure',
  );
  // Persisted diagnostics fill a missing code with this runtime placeholder.
  const code =
    diagnostic?.error?.code === undefined || diagnostic.error.code === 'runtime_error'
      ? 'provider_error'
      : String(diagnostic.error.code);
  const body = diagnostic?.details?.body;
  const diagnosticMessage = diagnostic?.error?.message;
  return {
    code,
    name: diagnostic?.error?.name,
    message:
      (preferDiagnosticMessage ? diagnosticMessage : undefined) ??
      message.errorMessage ??
      diagnosticMessage ??
      'The provider request failed.',
    statusCode: diagnostic?.details?.statusCode ?? diagnostic?.details?.status,
    responseBody: typeof body === 'string' ? body : JSON.stringify(body),
    cause: diagnostic?.details?.modelError,
    finishReason:
      typeof message.rawStopReason === 'string' ? message.rawStopReason : message.stopReason,
    // Finite mode/protocol errors stay terminal; keep the existing user-retry policy otherwise.
    retryable: !isPiNonStreamingError(diagnostic?.error) && message.api !== 'cherry-image',
  };
}

/** Recovery can only use the direct attempt. Wrapped diagnostics are for reporting. */
export function readPiAttemptError(message: AssistantMessage) {
  const source = piErrorSource(message);
  return source && applyContentFilterRetryPolicy(normalizeAiErrorSource(source));
}

export function readPiTerminalError(
  message: AssistantMessage,
  { preferDiagnosticMessage = false } = {},
): RuntimeError | undefined {
  const source = piErrorSource(message, preferDiagnosticMessage);
  return (
    source &&
    applyContentFilterRetryPolicy(
      normalizeAiError(source, [], { providerId: message.provider, modelId: message.model }),
    )
  );
}
