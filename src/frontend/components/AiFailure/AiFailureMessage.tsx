import { Button, MessagePart } from '@cherrystudio/ui/components';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';

import { canShowCloudUpgradeEntries } from '@/frontend/appShell/cloud/billingChannel';
import { classifyCloudFailureAction } from '@/frontend/appShell/cloud/cloudSubscriptionSummary';
import { openSubscriptionSheet } from '@/frontend/appShell/cloud/subscriptionSheetStore';
import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { useQuery } from '@/frontend/data';
import { useCloud } from '@/frontend/hooks/useCloud';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { isOversizedAiAttachment } from '@/shared/utils/aiFailure';

import {
  aiFailureReasonTitleKey,
  type AiFailureData,
  isAiFailureReason,
  readAiFailureDetail,
} from './aiFailureDetail';

const DETAIL_SIZES = ['compact', 'large'] as const;

const AI_FAILURE_MESSAGE_KEYS: Readonly<Partial<Record<AiFailureReason, string>>> = {
  auth: 'chat.errorPart.message.auth',
  context_length: 'chat.errorPart.message.contextLength',
  model_not_found: 'chat.errorPart.message.modelNotFound',
  payload_too_large: 'chat.errorPart.message.payloadTooLarge',
  permission: 'chat.errorPart.message.permission',
  quota: 'chat.errorPart.message.quota',
};

export function AiFailureMessage({
  data,
  title: fallbackTitle,
  message: fallbackMessage,
  detailTestID = 'error-part-detail',
  onReport,
}: {
  data: AiFailureData;
  title?: string;
  message?: string;
  detailTestID?: string;
  onReport?: (destination?: 'feedback' | 'diagnosis') => void;
}) {
  const { t } = useTranslation();
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const { reasonCode, retryable } = data;

  const source = data.source;
  const code =
    source && typeof source === 'object' && 'code' in source && typeof source.code === 'string'
      ? source.code.toLowerCase()
      : data.code?.toLowerCase();
  const context = data.context;
  const providerId =
    context && typeof context === 'object' && 'providerId' in context
      ? context.providerId
      : undefined;
  const modelId =
    context &&
    typeof context === 'object' &&
    'modelId' in context &&
    typeof context.modelId === 'string'
      ? context.modelId
      : undefined;
  const cloudAction = classifyCloudFailureAction({
    code,
    reasonCode,
    providerId,
    isEnterprise: isEnterpriseProfile(),
  });
  const { data: providers } = useQuery('/providers', {
    enabled: reasonCode === 'quota' && typeof providerId === 'string',
  });
  const providerName =
    reasonCode === 'quota' && typeof providerId === 'string'
      ? providers?.find((provider) => provider.id === providerId)?.name
      : undefined;
  const rejectedRequest =
    reasonCode === 'unknown' &&
    source &&
    typeof source === 'object' &&
    'layer' in source &&
    source.layer === 'provider' &&
    (code === 'upstream_bad_request' ||
      (context &&
        typeof context === 'object' &&
        'statusCode' in context &&
        context.statusCode === 400));
  const streamDisconnected =
    code === 'stream_disconnected' &&
    (reasonCode === 'network' || reasonCode === 'stream_interrupted');
  const streamingRequired = code === 'non_streaming_mode_unsupported';
  const attachmentMessage =
    code === 'attachment_model_unsupported'
      ? t('attachments.issue.model-unsupported')
      : code === 'attachment_unavailable'
        ? t('attachments.issue.unavailable')
        : undefined;
  const titleKey = streamingRequired
    ? 'chat.errorPart.reason.streamingRequired'
    : rejectedRequest
      ? 'chat.errorPart.reason.requestRejected'
      : streamDisconnected
        ? aiFailureReasonTitleKey('stream_interrupted')
        : aiFailureReasonTitleKey(reasonCode);
  const title = titleKey ? t(titleKey) : (fallbackTitle ?? t('chat.errorPart.title'));
  const cloudMessage =
    code === 'account_disabled' || code === 'cloud_account_disabled'
      ? 'cloud.accountDisabled'
      : code === 'entitlement_inactive' || code === 'cloud_subscription_required'
        ? 'cloud.planRequired'
        : code === 'cloud_activation_required'
          ? 'cloud.activationRequired'
          : undefined;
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
    : isAiFailureReason(reasonCode)
      ? AI_FAILURE_MESSAGE_KEYS[reasonCode]
      : undefined;
  const message = streamingRequired
    ? t('chat.errorPart.message.streamingRequired')
    : cloudMessage
      ? t(cloudMessage)
      : (fallbackMessage ??
        t(
          code === 'amd_activation_required' || code === 'cloud_amd_activation_required'
            ? 'cloud.amd.activationRequired'
            : code === 'amd_credential_invalid'
              ? 'cloud.amd.checkStatus'
              : code === 'amd_access_denied'
                ? 'cloud.amd.accessDenied'
                : rejectedRequest
                  ? 'chat.errorPart.message.requestRejected'
                  : streamDisconnected
                    ? 'chat.errorPart.message.streamInterrupted'
                    : providerName
                      ? 'chat.errorPart.message.providerQuota'
                      : (failureMessageKey ??
                        (retryable === true
                          ? 'chat.errorPart.retryable'
                          : 'chat.errorPart.message')),
          { provider: providerName },
        ));

  const error = (
    <MessagePart.Error
      accessibilityHint={t('chat.errorPart.detail.hint')}
      message={attachmentMessage ?? message}
      onPress={() => setIsDetailOpen(true)}
      title={attachmentMessage !== undefined ? t('attachments.sendRejected') : title}
    />
  );
  return (
    <>
      {cloudAction ? (
        <View className="gap-2">
          {error}
          {cloudAction === 'subscription_required' ? (
            <AiFailureUpgradeButton modelId={modelId} />
          ) : (
            <View className="flex-row">
              <Button
                onPress={() => router.push('/settings/usage')}
                shape="pill"
                size="xs"
                testID="ai-failure-view-usage"
                variant="tonal"
              >
                {t('cloud.error.viewUsage')}
              </Button>
            </View>
          )}
        </View>
      ) : (
        error
      )}
      {isDetailOpen ? (
        <AiFailureDetailSheet
          data={data}
          testID={detailTestID}
          onClose={() => setIsDetailOpen(false)}
          onReport={onReport}
        />
      ) : null}
    </>
  );
}

function AiFailureUpgradeButton({ modelId }: { modelId?: string }) {
  const { state: cloudState } = useCloud();
  const { t } = useTranslation();
  if (
    !canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel,
      billingState: cloudState.billing,
    })
  ) {
    return null;
  }
  return (
    <View className="flex-row">
      <Button
        onPress={() => openSubscriptionSheet({ source: 'chat_error', modelId })}
        shape="pill"
        size="xs"
        testID="ai-failure-upgrade"
        variant="default"
      >
        {t('cloud.upgrade')}
      </Button>
    </View>
  );
}

/**
 * Diagnostic detail the user explicitly asked for: the persisted `message`
 * and failure snapshot are shown directly in readable sections.
 */
export function AiFailureDetailSheet({
  data,
  onClose,
  onReport,
  testID,
}: {
  testID: string;
  data: AiFailureData;
  onClose: () => void;
  /** Opening feedback dismisses this sheet through the shared overlay navigation. */
  onReport?: (destination?: 'feedback' | 'diagnosis') => void;
}) {
  const { t } = useTranslation();
  const detail = readAiFailureDetail(data);
  const facts = Object.fromEntries(detail.facts.map((fact) => [t(fact.labelKey), fact.value]));

  return (
    <MessagePart.Detail
      headerAction={
        onReport ? (
          <Button onPress={() => onReport()} size="sm" testID={`${testID}-report`} variant="ghost">
            <Button.Label>{t('settings.about.feedback.reportProblem')}</Button.Label>
          </Button>
        ) : undefined
      }
      footer={
        onReport ? (
          <Button onPress={() => onReport('diagnosis')} testID={`${testID}-diagnose`}>
            <Button.Label>{t('diagnosis.checkProblem')}</Button.Label>
          </Button>
        ) : undefined
      }
      onClose={onClose}
      sizes={DETAIL_SIZES}
      testID={testID}
      title={t('chat.errorPart.detail.title')}
    >
      {detail.message ? (
        <MessageDetailText
          tone="danger"
          title={t('chat.errorPart.detail.message')}
          value={detail.message}
        />
      ) : null}
      <MessagePart.ValueSection title={t('chat.errorPart.detail.facts')} value={facts} />
      {detail.responseBody ? (
        <MessageDetailText
          title={t('chat.errorPart.detail.responseBody')}
          value={detail.responseBody}
          variant="code"
        />
      ) : null}
    </MessagePart.Detail>
  );
}
