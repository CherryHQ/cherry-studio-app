import type { Translate, TextKey } from '@/frontend/i18n';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { OPENAI_OIDC_PROVIDER_ID } from '@/shared/data/providerOAuth';
import { isAiProviderRequestRejected, isOversizedAiAttachment } from '@/shared/utils/aiFailure';

import {
  aiFailureReasonTitleKey,
  type AiFailureData,
  isAiFailureReason,
  readProviderFailureSummary,
} from './aiFailureDetail';

const AI_FAILURE_MESSAGE_KEYS: Readonly<Partial<Record<AiFailureReason, TextKey>>> = {
  auth: 'chat.errorPart.message.auth',
  context_length: 'chat.errorPart.message.contextLength',
  model_not_found: 'chat.errorPart.message.modelNotFound',
  payload_too_large: 'chat.errorPart.message.payloadTooLarge',
  permission: 'chat.errorPart.message.permission',
  quota: 'chat.errorPart.message.quota',
};

const ATTACHMENT_MESSAGE_KEYS: Readonly<Record<string, TextKey>> = {
  attachment_model_unsupported: 'attachments.issue.model-unsupported',
  attachment_unavailable: 'attachments.issue.unavailable',
};

const CLOUD_MESSAGE_KEYS: Readonly<Record<string, TextKey>> = {
  account_disabled: 'cloud.accountDisabled',
  cloud_account_disabled: 'cloud.accountDisabled',
  entitlement_inactive: 'cloud.planRequired',
  cloud_subscription_required: 'cloud.planRequired',
  cloud_activation_required: 'cloud.activationRequired',
};

const AMD_MESSAGE_KEYS: Readonly<Record<string, TextKey>> = {
  amd_activation_required: 'cloud.amd.activationRequired',
  cloud_amd_activation_required: 'cloud.amd.activationRequired',
  amd_credential_invalid: 'cloud.amd.checkStatus',
  amd_access_denied: 'cloud.amd.accessDenied',
};

type FailureFlags = {
  code: string | undefined;
  modelBusy: boolean;
  cloudRateLimited: boolean;
  rejectedRequest: boolean;
  streamDisconnected: boolean;
  streamingRequired: boolean;
  outputLengthLimit: boolean;
  webLookupFailed: boolean;
};

function getFailureFlags(
  data: AiFailureData,
  sourceLayer: string | undefined,
  code: string | undefined,
): FailureFlags {
  const { reasonCode, context } = data;
  return {
    code,
    modelBusy:
      sourceLayer === 'provider' &&
      code === 'concurrency_limited' &&
      (reasonCode === 'provider_unavailable' || reasonCode === 'rate_limit'),
    cloudRateLimited:
      sourceLayer === 'provider' &&
      reasonCode === 'rate_limit' &&
      code === 'rate_limited' &&
      context !== null &&
      typeof context === 'object' &&
      'providerId' in context &&
      context.providerId === CLOUD_PROVIDER_ID,
    rejectedRequest: isAiProviderRequestRejected(data),
    streamDisconnected:
      code === 'stream_disconnected' &&
      (reasonCode === 'network' || reasonCode === 'stream_interrupted'),
    streamingRequired: code === 'non_streaming_mode_unsupported',
    outputLengthLimit: code === 'output_length_limit',
    webLookupFailed: sourceLayer === 'tool' && code === 'web_lookup_failed',
  };
}

export function resolveAiFailureTitle({
  data,
  sourceLayer,
  code,
  fallbackTitle,
  t,
}: {
  data: AiFailureData;
  sourceLayer: string | undefined;
  code: string | undefined;
  fallbackTitle?: string;
  t: Translate;
}): string {
  const flags = getFailureFlags(data, sourceLayer, code);
  if (flags.streamingRequired) return t('chat.errorPart.reason.streamingRequired');
  if (flags.outputLengthLimit) return t('chat.errorPart.reason.outputLengthLimit');
  if (flags.webLookupFailed) return t('chat.errorPart.reason.webLookupFailed');
  if (flags.modelBusy) return t('chat.errorPart.reason.modelBusy');
  if (flags.cloudRateLimited) return t('chat.errorPart.reason.requestLimited');
  if (flags.rejectedRequest) return t('chat.errorPart.reason.requestRejected');
  if (flags.streamDisconnected) {
    const key = aiFailureReasonTitleKey('stream_interrupted');
    return key ? t(key) : (fallbackTitle ?? t('chat.errorPart.title'));
  }
  const reasonKey = aiFailureReasonTitleKey(data.reasonCode);
  return reasonKey ? t(reasonKey) : (fallbackTitle ?? t('chat.errorPart.title'));
}

/** An account sign-in failed, so there is no API key to check. */
function getAccountAuthMessageKey(data: AiFailureData): TextKey | undefined {
  const { context, reasonCode, source } = data;
  if (reasonCode !== 'auth') return undefined;
  if (
    source !== null &&
    typeof source === 'object' &&
    'name' in source &&
    source.name === 'ProviderAccountError'
  )
    return 'chat.errorPart.message.signIn';
  // The provider refused the token, so the app can still show this account as signed in.
  if (
    context !== null &&
    typeof context === 'object' &&
    'providerId' in context &&
    context.providerId === OPENAI_OIDC_PROVIDER_ID
  )
    return 'settings.provider.account.rejected';
  return undefined;
}

function resolveParameterMessage(
  data: AiFailureData,
  hasFailureMessageKey: boolean,
  t: Translate,
): string | undefined {
  if (data.reasonCode !== 'invalid_input' || hasFailureMessageKey) return undefined;
  const summary = readProviderFailureSummary(data);
  const { parameter, status, code } = summary ?? {};
  if (parameter) {
    if (status && code) {
      return t('chat.errorPart.message.rejectedParameter', { parameter, status, code });
    }
    if (status) return t('chat.errorPart.message.rejectedParameterStatus', { parameter, status });
    if (code) return t('chat.errorPart.message.rejectedParameterCode', { parameter, code });
    return undefined;
  }
  if (status === 400 && code) {
    return t('chat.errorPart.message.invalidRequest', { status, code });
  }
  return undefined;
}

export function resolveAiFailureMessage({
  data,
  sourceLayer,
  code,
  fallbackMessage,
  providerName,
  t,
}: {
  data: AiFailureData;
  sourceLayer: string | undefined;
  code: string | undefined;
  fallbackMessage?: string;
  providerName?: string;
  t: Translate;
}): string {
  const flags = getFailureFlags(data, sourceLayer, code);
  if (flags.streamingRequired) return t('chat.errorPart.message.streamingRequired');
  if (flags.outputLengthLimit) return t('chat.errorPart.message.outputLengthLimit');
  if (flags.webLookupFailed) return t('chat.errorPart.message.webLookupFailed');
  if (code && Object.hasOwn(CLOUD_MESSAGE_KEYS, code)) return t(CLOUD_MESSAGE_KEYS[code]);

  const context = data.context;
  const failureMessageKey = isOversizedAiAttachment({
    code,
    message: data.message ?? '',
    responseBody:
      context &&
      typeof context === 'object' &&
      'responseBody' in context &&
      typeof context.responseBody === 'string'
        ? context.responseBody
        : undefined,
  })
    ? 'chat.errorPart.message.attachmentTooLarge'
    : (getAccountAuthMessageKey(data) ??
      (isAiFailureReason(data.reasonCode) ? AI_FAILURE_MESSAGE_KEYS[data.reasonCode] : undefined));

  const parameterMessage = resolveParameterMessage(data, Boolean(failureMessageKey), t);
  if (parameterMessage) return parameterMessage;
  if (fallbackMessage !== undefined) return fallbackMessage;

  if ((flags.modelBusy || flags.cloudRateLimited) && data.retryable === true)
    return t('chat.errorPart.message.retryLater');
  if (code && Object.hasOwn(AMD_MESSAGE_KEYS, code)) {
    return t(AMD_MESSAGE_KEYS[code]);
  }
  if (flags.rejectedRequest) {
    return t('chat.errorPart.message.requestRejected');
  }
  if (flags.streamDisconnected) {
    return t('chat.errorPart.message.streamInterrupted');
  }
  if (providerName) {
    return t('chat.errorPart.message.providerQuota', { provider: providerName });
  }
  const fallbackKey =
    failureMessageKey ??
    (data.retryable === true ? 'chat.errorPart.retryable' : 'chat.errorPart.message');
  return t(fallbackKey);
}

export function resolveAiFailurePresentation(params: {
  data: AiFailureData;
  sourceLayer: string | undefined;
  code: string | undefined;
  fallbackTitle?: string;
  fallbackMessage?: string;
  providerName?: string;
  t: Translate;
}): { title: string; message: string } {
  const attachmentMessageKey =
    params.code && Object.hasOwn(ATTACHMENT_MESSAGE_KEYS, params.code)
      ? ATTACHMENT_MESSAGE_KEYS[params.code]
      : undefined;
  if (attachmentMessageKey) {
    return {
      title: params.t('attachments.sendRejected'),
      message: params.t(attachmentMessageKey),
    };
  }
  return {
    title: resolveAiFailureTitle(params),
    message: resolveAiFailureMessage(params),
  };
}
