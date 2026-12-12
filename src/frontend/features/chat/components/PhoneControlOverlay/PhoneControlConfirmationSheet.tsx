import { BottomSheet, Button, Image, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type {
  PhoneControlModule,
  PhoneControlPendingConfirmation,
  PhoneControlSensitiveActionKind,
} from '@/shared/contracts/phoneControl';
import type { ActionApprovalChoice, ActionRiskLevel } from '@/shared/utils/actionRiskPolicy';

const ACTION_KINDS = {
  send: ['phoneControl.confirmation.kind.send', 'Send'],
  pay: ['phoneControl.confirmation.kind.pay', 'Payment'],
  order: ['phoneControl.confirmation.kind.order', 'Order'],
  delete: ['phoneControl.confirmation.kind.delete', 'Delete'],
  publish: ['phoneControl.confirmation.kind.publish', 'Publish'],
  other: ['phoneControl.confirmation.kind.other', 'Sensitive action'],
} as const satisfies Record<PhoneControlSensitiveActionKind, readonly [string, string]>;

const RISK_LEVELS = {
  read: 'phoneControl.confirmation.risk.read',
  change: 'phoneControl.confirmation.risk.change',
  external: 'phoneControl.confirmation.risk.external',
  irreversible: 'phoneControl.confirmation.risk.irreversible',
  unknown: 'phoneControl.confirmation.risk.unknown',
} as const satisfies Record<ActionRiskLevel, string>;

const ignoreClose = () => undefined;

type Confirmation = PhoneControlPendingConfirmation;
type Respond = PhoneControlModule['respondToConfirmation'];

export function PhoneControlConfirmationSheet({
  appLabel,
  confirmation,
  isFocused,
  onRespond,
}: {
  appLabel: string;
  confirmation: Confirmation | null;
  isFocused: boolean;
  onRespond: Respond;
}) {
  // Keep the request visible through the controlled close animation.
  const [shown, setShown] = useState(confirmation);
  if (confirmation && confirmation !== shown) setShown(confirmation);
  if (!shown) return null;

  return (
    <ConfirmationSheet
      appLabel={appLabel}
      confirmation={shown}
      key={shown.id}
      onClosed={() => {
        if (!confirmation) setShown(null);
      }}
      onRespond={onRespond}
      open={isFocused && confirmation !== null}
    />
  );
}

function ConfirmationSheet({
  appLabel,
  confirmation,
  onClosed,
  onRespond,
  open,
}: {
  appLabel: string;
  confirmation: Confirmation;
  onClosed: () => void;
  onRespond: Respond;
  open: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isRunning, run } = useAsyncAction();
  const [kindKey, kindLabel] = ACTION_KINDS[confirmation.actionKind];
  const { screenshotBase64, targetPoint, targetDescription, transactionSummary } = confirmation;
  const aspectRatio = targetPoint && targetPoint.displayWidth / targetPoint.displayHeight;
  const showTarget =
    targetDescription && !transactionSummary?.split('\n').includes(targetDescription);
  const submit = async (choice: ActionApprovalChoice) => {
    const outcome = await run(() => onRespond(confirmation.id, choice));
    if (outcome.status === 'failed') {
      toast.show({
        label: t('phoneControl.confirmation.responseFailed', 'Could not send your decision'),
        variant: 'danger',
      });
    }
  };

  return (
    <BottomSheet
      dismissible={false}
      footer={
        <View className="gap-2">
          <Button disabled={!open || isRunning} onPress={() => void submit('once')}>
            <Button.Label>
              {t(
                confirmation.isPayment
                  ? 'phoneControl.confirmation.confirmOnce'
                  : 'phoneControl.confirmation.allowOnce',
              )}
            </Button.Label>
          </Button>
          {confirmation.allowTaskWide && !confirmation.isPayment ? (
            <Button
              disabled={!open || isRunning}
              onPress={() => void submit('task')}
              variant="secondary"
            >
              <Button.Label>{t('phoneControl.confirmation.allowTask')}</Button.Label>
            </Button>
          ) : null}
          <Button
            disabled={!open || isRunning}
            onPress={() => void submit('deny')}
            variant="secondary"
          >
            <Button.Label>{t('common.cancel')}</Button.Label>
          </Button>
        </View>
      }
      onClose={ignoreClose}
      onClosed={onClosed}
      open={open}
      size="content"
      title={t('phoneControl.confirmation.title', 'Confirm phone action')}
    >
      <View className="gap-3 px-5 pt-2 pb-4">
        <View className="flex-row flex-wrap items-center gap-2">
          <View className="rounded-full bg-secondary px-2 py-1">
            <Text className="font-medium text-xs text-foreground">{t(kindKey, kindLabel)}</Text>
          </View>
          <Text className="shrink text-sm text-muted-foreground">
            {confirmation.appLabel ?? confirmation.packageName ?? appLabel}
          </Text>
        </View>
        <Text className="text-sm font-medium text-foreground">
          {t(RISK_LEVELS[confirmation.riskLevel])}
        </Text>
        {confirmation.isPayment ? (
          <Text className="text-sm text-muted-foreground">
            {t('phoneControl.confirmation.paymentNotice')}
          </Text>
        ) : confirmation.allowTaskWide ? (
          <Text className="text-sm text-muted-foreground">
            {t('phoneControl.confirmation.taskNotice')}
          </Text>
        ) : null}
        <Text className="text-base text-foreground" selectable>
          {confirmation.summary}
        </Text>
        {screenshotBase64 ? (
          <View className="items-center rounded-lg border border-border bg-secondary p-3">
            <View
              className="max-w-full"
              style={
                aspectRatio
                  ? { aspectRatio, width: Math.min(288, 208 * aspectRatio) }
                  : { width: '100%', height: 208 }
              }
            >
              <Image
                accessible
                accessibilityLabel={t('phoneControl.overlay.preview')}
                cachePolicy="none"
                className="size-full"
                contentFit="contain"
                source={`data:image/jpeg;base64,${screenshotBase64}`}
              />
              {targetPoint ? (
                <View
                  pointerEvents="none"
                  className="absolute size-5 items-center justify-center rounded-full border-2 border-primary-foreground"
                  style={{
                    left: `${(100 * targetPoint.x) / targetPoint.displayWidth}%`,
                    top: `${(100 * targetPoint.y) / targetPoint.displayHeight}%`,
                    transform: [{ translateX: -10 }, { translateY: -10 }],
                  }}
                >
                  <View className="size-full rounded-full border-2 border-primary bg-primary/20" />
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
        {targetDescription || transactionSummary ? (
          <View className="gap-1">
            <Text className="font-medium text-xs text-muted-foreground">
              {t('phoneControl.confirmation.target', 'Target')}
            </Text>
            {transactionSummary ? (
              <Text className="text-base font-semibold text-foreground" selectable>
                {transactionSummary}
              </Text>
            ) : null}
            {showTarget ? (
              <Text className="text-sm text-foreground" selectable>
                {targetDescription}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}
