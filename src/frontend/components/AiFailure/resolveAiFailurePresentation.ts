import type { TFunction } from 'i18next';

import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { PROVIDER_ACCOUNT_ERROR_CODES } from '@/shared/contracts/providerAccounts';
import { isAiProviderRequestRejected, isOversizedAiAttachment } from '@/shared/utils/aiFailure';

import {
  aiFailureReasonTitleKey,
  type AiFailureData,
  isAiFailureReason,
  readProviderFailureSummary,
} from './aiFailureDetail';

const AI_FAILURE_MESSAGE_KEYS: Readonly<Partial<Record<AiFailureReason, string>>> = {
  auth: 'chat.errorPart.message.auth',
  context_length: 'chat.errorPart.message.contextLength',
  model_not_found: 'chat.errorPart.message.modelNotFound',
  payload_too_large: 'chat.errorPart.message.payloadTooLarge',
  permission: 'chat.errorPart.message.permission',
  quota: 'chat.errorPart.message.quota',
};

const ATTACHMENT_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  attachment_model_unsupported: 'attachments.issue.model-unsupported',
  attachment_unavailable: 'attachments.issue.unavailable',
};

const CLOUD_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  account_disabled: 'cloud.accountDisabled',
  cloud_account_disabled: 'cloud.accountDisabled',
  entitlement_inactive: 'cloud.planRequired',
  cloud_subscription_required: 'cloud.planRequired',
  cloud_activation_required: 'cloud.activationRequired',
};

const AMD_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  amd_activation_required: 'cloud.amd.activationRequired',
  cloud_amd_activation_required: 'cloud.amd.activationRequired',
  amd_credential_invalid: 'cloud.amd.checkStatus',
  amd_access_denied: 'cloud.amd.accessDenied',
};

const PROVIDER_ACCOUNT_MESSAGE_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PROVIDER_ACCOUNT_ERROR_CODES)
    // A cancelled background refresh must not tell the user that interactive sign-in was cancelled.
    .filter(([reason]) => reason !== 'cancelled')
    .map(([reason, code]) => [code, `settings.provider.account.errors.${reason}`]),
);

type FailureFlags = {
  code: string | undefined;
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
  const { reasonCode } = data;
  return {
    code,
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
  t: TFunction;
}): string {
  const flags = getFailureFlags(data, sourceLayer, code);
  if (flags.streamingRequired) return t('chat.errorPart.reason.streamingRequired');
  if (flags.outputLengthLimit) return t('chat.errorPart.reason.outputLengthLimit');
  if (flags.webLookupFailed) return t('chat.errorPart.reason.webLookupFailed');
  if (flags.rejectedRequest) return t('chat.errorPart.reason.requestRejected');
  if (flags.streamDisconnected) {
    const key = aiFailureReasonTitleKey('stream_interrupted');
    return key ? t(key) : (fallbackTitle ?? t('chat.errorPart.title'));
  }
  const reasonKey = aiFailureReasonTitleKey(data.reasonCode);
  return reasonKey ? t(reasonKey) : (fallbackTitle ?? t('chat.errorPart.title'));
}

function resolveParameterMessage(
  data: AiFailureData,
  hasFailureMessageKey: boolean,
  t: TFunction,
): string | undefined {
  if (data.reasonCode !== 'invalid_input' || hasFailureMessageKey) return undefined;
  const summary = readProviderFailureSummary(data);
  if (summary?.parameter) {
    if (summary.status && summary.code) {
      return t('chat.errorPart.message.rejectedParameter', summary);
    }
    if (summary.status) return t('chat.errorPart.message.rejectedParameterStatus', summary);
    if (summary.code) return t('chat.errorPart.message.rejectedParameterCode', summary);
    return undefined;
  }
  if (summary?.status === 400 && summary.code) {
    return t('chat.errorPart.message.invalidRequest', summary);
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
  t: TFunction;
}): string {
  const flags = getFailureFlags(data, sourceLayer, code);
  if (flags.streamingRequired) return t('chat.errorPart.message.streamingRequired');
  if (flags.outputLengthLimit) return t('chat.errorPart.message.outputLengthLimit');
  if (flags.webLookupFailed) return t('chat.errorPart.message.webLookupFailed');
  if (code && Object.hasOwn(CLOUD_MESSAGE_KEYS, code)) return t(CLOUD_MESSAGE_KEYS[code]);
  if (code && Object.hasOwn(PROVIDER_ACCOUNT_MESSAGE_KEYS, code)) {
    return t(PROVIDER_ACCOUNT_MESSAGE_KEYS[code]);
  }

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
    : isAiFailureReason(data.reasonCode)
      ? AI_FAILURE_MESSAGE_KEYS[data.reasonCode]
      : undefined;

  const parameterMessage = resolveParameterMessage(data, Boolean(failureMessageKey), t);
  if (parameterMessage) return parameterMessage;
  if (fallbackMessage !== undefined) return fallbackMessage;

  if (code && Object.hasOwn(AMD_MESSAGE_KEYS, code)) {
    return t(AMD_MESSAGE_KEYS[code], { provider: providerName });
  }
  if (flags.rejectedRequest) {
    return t('chat.errorPart.message.requestRejected', { provider: providerName });
  }
  if (flags.streamDisconnected) {
    return t('chat.errorPart.message.streamInterrupted', { provider: providerName });
  }
  if (providerName) {
    return t('chat.errorPart.message.providerQuota', { provider: providerName });
  }
  const fallbackKey =
    failureMessageKey ??
    (data.retryable === true ? 'chat.errorPart.retryable' : 'chat.errorPart.message');
  return t(fallbackKey, { provider: providerName });
}

export function resolveAiFailurePresentation(params: {
  data: AiFailureData;
  sourceLayer: string | undefined;
  code: string | undefined;
  fallbackTitle?: string;
  fallbackMessage?: string;
  providerName?: string;
  t: TFunction;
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
