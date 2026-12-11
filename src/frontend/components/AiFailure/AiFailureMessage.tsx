import { Button, MessagePart } from '@cherrystudio/ui/components';
import { router } from 'expo-router';
import { type ComponentProps, createContext, use, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';

import { canShowCloudUpgradeEntries } from '@/frontend/appShell/cloud/billingChannel';
import {
  classifyCloudFailureAction,
  isFreeCloudModel,
} from '@/frontend/appShell/cloud/cloudSubscriptionSummary';
import { openSubscriptionSheet } from '@/frontend/appShell/cloud/subscriptionSheetStore';
import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { useQuery } from '@/frontend/data';
import { useCloud } from '@/frontend/hooks/useCloud';
import { useContextCompaction } from '@/frontend/hooks/useContextCompaction';
import type { AiFailureReason } from '@/shared/contracts/aiFailure';
import { type CloudState, getActiveCloudEntitlements } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { isAiProviderRequestRejected, isOversizedAiAttachment } from '@/shared/utils/aiFailure';

import {
  aiFailureReasonTitleKey,
  type AiFailureData,
  isAiFailureReason,
  readAiFailureDetail,
} from './aiFailureDetail';

export const AiFailureModelSwitchContext = createContext<(() => void) | undefined>(undefined);

export type AiFailureRecovery = {
  canCompact?: boolean;
  onCompact?: () => Promise<unknown> | void;
  onNewChat?: () => void;
};

export const AiFailureRecoveryContext = createContext<AiFailureRecovery | undefined>(undefined);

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
  const cloudFailure = classifyCloudFailureAction({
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
  const rejectedRequest = isAiProviderRequestRejected(data);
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

  const errorProps = {
    accessibilityHint: t('chat.errorPart.detail.hint'),
    message: attachmentMessage ?? message,
    onPress: () => setIsDetailOpen(true),
    title: attachmentMessage !== undefined ? t('attachments.sendRejected') : title,
  };
  return (
    <>
      {cloudFailure ? (
        <CloudAiFailureMessage
          action={cloudFailure}
          code={code}
          errorProps={errorProps}
          modelId={modelId}
        />
      ) : rejectedRequest || reasonCode === 'context_length' ? (
        <RecoverableAiFailureMessage errorProps={errorProps} />
      ) : (
        <MessagePart.Error {...errorProps} />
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

function RecoverableAiFailureMessage({
  errorProps,
}: {
  errorProps: ComponentProps<typeof MessagePart.Error>;
}) {
  const { t } = useTranslation();
  const recovery = use(AiFailureRecoveryContext);
  const onCompact = recovery?.canCompact ? recovery.onCompact : undefined;
  const onNewChat = recovery?.onNewChat;
  if (!onCompact && !onNewChat) return <MessagePart.Error {...errorProps} />;

  return (
    <View className="gap-2">
      <MessagePart.Error {...errorProps} />
      <View className="flex-row flex-wrap gap-2">
        {onCompact ? <AiFailureCompactionButton onCompact={onCompact} /> : null}
        {onNewChat ? (
          <Button
            onPress={onNewChat}
            shape="pill"
            size="xs"
            testID="ai-failure-new-chat"
            variant="tonal"
          >
            {t('navigation.newChat')}
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function AiFailureCompactionButton({
  onCompact,
}: {
  onCompact: NonNullable<AiFailureRecovery['onCompact']>;
}) {
  const { t } = useTranslation();
  const { isCompacting, onPress } = useContextCompaction(onCompact);
  return (
    <Button
      disabled={isCompacting}
      loading={isCompacting}
      onPress={onPress}
      shape="pill"
      size="xs"
      testID="ai-failure-compact-context"
    >
      {t('chat.compaction.action')}
    </Button>
  );
}

function CloudAiFailureMessage({
  action,
  code,
  errorProps,
  modelId,
}: {
  action: NonNullable<ReturnType<typeof classifyCloudFailureAction>>;
  code?: string;
  errorProps: ComponentProps<typeof MessagePart.Error>;
  modelId?: string;
}) {
  const { t } = useTranslation();
  const { state: cloudState } = useCloud();
  const isFreeQuota =
    action === 'quota_exhausted' &&
    (code === 'cloud_quota_exhausted' || code === 'quota_exhausted') &&
    isFreeCloudModel(cloudState, modelId);
  return (
    <View className="gap-2">
      <MessagePart.Error
        {...errorProps}
        message={isFreeQuota ? t('cloud.error.freeDailyLimit') : errorProps.message}
      />
      {action === 'subscription_required' ? (
        <View className="flex-row">
          <AiFailureUpgradeButton cloudState={cloudState} modelId={modelId} />
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {isFreeQuota ? <FreeQuotaRecovery cloudState={cloudState} modelId={modelId} /> : null}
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
  );
}

function FreeQuotaRecovery({ cloudState, modelId }: { cloudState: CloudState; modelId?: string }) {
  const { t } = useTranslation();
  const onSwitchModel = use(AiFailureModelSwitchContext);
  const isSubscribed = getActiveCloudEntitlements(cloudState).length > 0;
  if (onSwitchModel && isSubscribed) {
    return (
      <Button
        onPress={onSwitchModel}
        shape="pill"
        size="xs"
        testID="ai-failure-switch-subscription-model"
      >
        {t('cloud.subscription.useModel')}
      </Button>
    );
  }
  return isSubscribed ? null : <AiFailureUpgradeButton cloudState={cloudState} modelId={modelId} />;
}

function AiFailureUpgradeButton({
  cloudState,
  modelId,
}: {
  cloudState: CloudState;
  modelId?: string;
}) {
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
    <Button
      onPress={() => openSubscriptionSheet({ source: 'chat_error', modelId })}
      shape="pill"
      size="xs"
      testID="ai-failure-upgrade"
      variant="default"
    >
      {t('cloud.upgrade')}
    </Button>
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
