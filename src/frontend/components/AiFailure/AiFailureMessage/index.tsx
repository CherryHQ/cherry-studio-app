import { Button, MessagePart } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { router } from 'expo-router';
import { type ComponentProps, type ReactNode, createContext, use, useState } from 'react';
import { Platform } from 'react-native';

import { canShowCloudUpgradeEntries } from '@/frontend/appShell/cloud/billingChannel';
import {
  classifyCloudFailureAction,
  isFreeCloudModel,
} from '@/frontend/appShell/cloud/cloudSubscriptionSummary';
import { openSubscriptionSheet } from '@/frontend/appShell/cloud/subscriptionSheetStore';
import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { useQuery } from '@/frontend/data';
import { useCloud } from '@/frontend/hooks/useCloud';
import { useI18n } from '@/frontend/i18n';
import {
  CLOUD_PROVIDER_ID,
  type CloudState,
  getActiveCloudEntitlements,
} from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import { type AiFailureData, readAiFailureDetail } from '../aiFailureDetail';
import { resolveAiFailurePresentation } from '../resolveAiFailurePresentation';

export const AiFailureModelSwitchContext = createContext<(() => void) | undefined>(undefined);

const DETAIL_SIZES = ['compact', 'large'] as const;

export function AiFailureMessage({
  data,
  title: fallbackTitle,
  message: fallbackMessage,
  detailTestID = 'error-part-detail',
  renderTrigger,
  onReport,
}: {
  data: AiFailureData;
  title?: string;
  message?: string;
  detailTestID?: string;
  renderTrigger?: (props: ComponentProps<typeof MessagePart.Error>) => ReactNode;
  onReport?: (destination?: 'feedback' | 'diagnosis') => void;
}) {
  const { t } = useI18n();
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const { reasonCode } = data;

  const source = data.source;
  const sourceLayer =
    source && typeof source === 'object' && 'layer' in source && typeof source.layer === 'string'
      ? source.layer
      : undefined;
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
  const { title, message } = resolveAiFailurePresentation({
    data,
    sourceLayer,
    code,
    fallbackTitle,
    fallbackMessage,
    providerName,
    t,
  });

  const errorProps = {
    accessibilityHint: t('chat.errorPart.detail.hint'),
    message,
    onPress: () => setIsDetailOpen(true),
    title,
  };
  const isThirdPartyQuota =
    !cloudFailure &&
    !isEnterpriseProfile() &&
    reasonCode === 'quota' &&
    typeof providerId === 'string' &&
    providerId.length > 0 &&
    providerId !== CLOUD_PROVIDER_ID;

  return (
    <>
      {renderTrigger ? (
        renderTrigger(errorProps)
      ) : cloudFailure ? (
        <CloudAiFailureMessage
          action={cloudFailure}
          code={code}
          errorProps={errorProps}
          modelId={modelId}
        />
      ) : isThirdPartyQuota ? (
        <ProviderQuotaFailureMessage errorProps={errorProps} />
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

function ProviderQuotaFailureMessage({
  errorProps,
}: {
  errorProps: ComponentProps<typeof MessagePart.Error>;
}) {
  const { t } = useI18n();
  const { state: cloudState } = useCloud();
  const canOfferSubscribe =
    (cloudState.phase === 'signed_out' ||
      (cloudState.phase === 'ready' && getActiveCloudEntitlements(cloudState).length === 0)) &&
    canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel,
      billingState: cloudState.billing,
    });
  if (!canOfferSubscribe) return <MessagePart.Error {...errorProps} />;
  return (
    <ContentStack gap="compact">
      <MessagePart.Error {...errorProps} />
      <Inline align="stretch">
        <Button
          onPress={() => openSubscriptionSheet({ source: 'chat_error' })}
          shape="pill"
          size="xs"
          testID="ai-failure-provider-quota-subscribe"
          variant="default"
        >
          {t('cloud.error.subscribeCherryAi')}
        </Button>
      </Inline>
    </ContentStack>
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
  const { t } = useI18n();
  const { state: cloudState } = useCloud();
  const isFreeQuota =
    action === 'quota_exhausted' &&
    (code === 'cloud_quota_exhausted' || code === 'quota_exhausted') &&
    isFreeCloudModel(cloudState, modelId);
  const isSubscribed = getActiveCloudEntitlements(cloudState).length > 0;
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel,
    billingState: cloudState.billing,
  });
  const freeQuotaMessage = isSubscribed
    ? t('cloud.error.freeDailyLimitSubscribed')
    : canShowUpgrade
      ? t('cloud.error.freeDailyLimitUnsubscribed')
      : t('cloud.error.freeDailyLimit');
  return (
    <ContentStack gap="compact">
      <MessagePart.Error
        {...errorProps}
        message={isFreeQuota ? freeQuotaMessage : errorProps.message}
      />
      {action === 'subscription_required' ? (
        <Inline align="stretch">
          <AiFailureUpgradeButton cloudState={cloudState} modelId={modelId} />
        </Inline>
      ) : (
        <Inline align="stretch" gap="compact" wrap>
          {isFreeQuota ? (
            <FreeQuotaRecovery
              canShowUpgrade={canShowUpgrade}
              isSubscribed={isSubscribed}
              modelId={modelId}
            />
          ) : null}
          <Button
            onPress={() => router.push('/settings/usage')}
            shape="pill"
            size="xs"
            testID="ai-failure-view-usage"
            variant="secondary"
          >
            {t('cloud.error.viewUsage')}
          </Button>
        </Inline>
      )}
    </ContentStack>
  );
}

function FreeQuotaRecovery({
  canShowUpgrade,
  isSubscribed,
  modelId,
}: {
  canShowUpgrade: boolean;
  isSubscribed: boolean;
  modelId?: string;
}) {
  const { t } = useI18n();
  const onSwitchModel = use(AiFailureModelSwitchContext);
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
  return isSubscribed || !canShowUpgrade ? null : (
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

function AiFailureUpgradeButton({
  cloudState,
  modelId,
}: {
  cloudState: CloudState;
  modelId?: string;
}) {
  const { t } = useI18n();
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
  const { t } = useI18n();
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
