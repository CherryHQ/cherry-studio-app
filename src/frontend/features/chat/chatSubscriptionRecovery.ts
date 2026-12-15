import type { ConversationSourceRef } from '@/frontend/appShell/conversation';
import type { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import type { MessageListItem } from '@/frontend/components/Message';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { UNIQUE_MODEL_ID_SEPARATOR } from '@/shared/data/types/model';
import { classifyAiFailureReason, isOversizedAiAttachment } from '@/shared/utils/aiFailure';

export type ChatSubscriptionModelChoice = {
  sessionId?: string;
  modelId: string | null;
  isUsingSubscriptionModel?: boolean;
  planName?: string;
  open: () => void;
};

/** Lets the transcript use the composer's current selection without owning a second model picker. */
export type ChatSubscriptionModelSource = ReturnType<
  typeof createComposerValue<ChatSubscriptionModelChoice | undefined>
>;

const RECOVERABLE_REASONS = new Set([
  'auth',
  'permission',
  'region',
  'model_not_found',
  'quota',
  'rate_limit',
  'provider_unavailable',
]);

const UPSTREAM_RECOVERY_CODES = new Set([
  'unsupported_country_region_territory',
  'model_deprecated',
  'deprecated_model',
  'provider_authentication_error',
  'provider_auth_error',
  'provider_auth',
  'upstream_auth_error',
  'upstream_region_blocked',
  'upstream_region_unsupported',
  'upstream_model_deprecated',
  'upstream_server_error',
]);

export function getSubscriptionPromptMessageId({
  executionSource,
  hasNewerMessages,
  isEnterprise,
  latestMessage,
  modelChoice,
}: {
  executionSource: ConversationSourceRef['kind'];
  hasNewerMessages: boolean;
  isEnterprise: boolean;
  latestMessage?: MessageListItem;
  /** Present only when an active paid plan has a compatible model the chat can select. */
  modelChoice?: ChatSubscriptionModelChoice;
}): string | undefined {
  if (
    executionSource !== 'local' ||
    isEnterprise ||
    hasNewerMessages ||
    !modelChoice ||
    modelChoice.modelId?.startsWith(CLOUD_PROVIDER_ID + UNIQUE_MODEL_ID_SEPARATOR) ||
    latestMessage?.role !== 'assistant' ||
    latestMessage.status !== 'error'
  ) {
    return undefined;
  }
  const error = latestMessage.data.parts?.findLast((part) => part.type === 'data-error');
  if (error?.type !== 'data-error') return undefined;

  const { code, context, source, reasonCode, message } = error.data;
  const sourceFacts =
    source && typeof source === 'object' && !Array.isArray(source) ? source : undefined;
  const contextFacts =
    context && typeof context === 'object' && !Array.isArray(context) ? context : undefined;
  const providerId = contextFacts?.providerId ?? latestMessage.model?.providerId;
  if (
    typeof providerId !== 'string' ||
    !providerId ||
    providerId === CLOUD_PROVIDER_ID ||
    latestMessage.model?.providerId === CLOUD_PROVIDER_ID ||
    sourceFacts?.layer === 'tool' ||
    sourceFacts?.layer === 'runtime'
  ) {
    return undefined;
  }
  const sourceCode = typeof sourceFacts?.code === 'string' ? sourceFacts.code : code;
  const codes = [sourceCode?.trim().toLowerCase(), code?.trim().toLowerCase()];
  if (
    codes.some(
      (value) =>
        value?.startsWith('attachment_') ||
        value?.startsWith('tool_') ||
        value === 'cancelled' ||
        value === 'canceled' ||
        value === 'aborted' ||
        value === 'upstream_bad_request',
    )
  ) {
    return undefined;
  }
  const facts = {
    code: sourceCode,
    message: message ?? '',
    statusCode: typeof contextFacts?.statusCode === 'number' ? contextFacts.statusCode : undefined,
    responseBody:
      typeof contextFacts?.responseBody === 'string' ? contextFacts.responseBody : undefined,
  };
  if (isOversizedAiAttachment(facts)) return undefined;
  const reason =
    typeof reasonCode !== 'string' ||
    reasonCode === 'unknown' ||
    (reasonCode === 'internal' && sourceFacts?.layer === 'provider')
      ? classifyAiFailureReason(facts)
      : reasonCode;
  if (RECOVERABLE_REASONS.has(reason)) return latestMessage.id;
  if (
    (reason === 'unknown' || reason === 'internal') &&
    codes.some(
      (value) => value && (UPSTREAM_RECOVERY_CODES.has(value) || RECOVERABLE_REASONS.has(value)),
    )
  ) {
    return latestMessage.id;
  }
  return undefined;
}
