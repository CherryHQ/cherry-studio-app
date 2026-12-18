import {
  Badge,
  BottomSheet,
  Button,
  GestureTargetPreview,
  SheetContent,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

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
  taskGoal,
  confirmation,
  isFocused,
  onRespond,
}: {
  appLabel: string;
  taskGoal?: string | null;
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
      taskGoal={taskGoal}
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
  taskGoal,
  confirmation,
  onClosed,
  onRespond,
  open,
}: {
  appLabel: string;
  taskGoal?: string | null;
  confirmation: Confirmation;
  onClosed: () => void;
  onRespond: Respond;
  open: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isRunning, run } = useAsyncAction();
  const [kindKey, kindLabel] = ACTION_KINDS[confirmation.actionKind];
  const { screenshotBase64, targetPoint, targetEndPoint, targetDescription, transactionSummary } =
    confirmation;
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
        <ContentStack gap="compact">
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
        </ContentStack>
      }
      onClose={ignoreClose}
      onClosed={onClosed}
      open={open}
      size="content"
      title={t('phoneControl.confirmation.title', 'Confirm phone action')}
    >
      <SheetContent.Fields layout="editor">
        <Inline gap="compact" wrap>
          <Badge accessible label={t(kindKey, kindLabel)} />
          <Typography.Description fit="shrink">
            {confirmation.appLabel ?? confirmation.packageName ?? appLabel}
          </Typography.Description>
        </Inline>
        {taskGoal ? (
          <Typography.Description numberOfLines={3}>{taskGoal}</Typography.Description>
        ) : null}
        <Typography.Compact emphasis="medium">
          {t(RISK_LEVELS[confirmation.riskLevel])}
        </Typography.Compact>
        {confirmation.isPayment ? (
          <Typography.Description>
            {t('phoneControl.confirmation.paymentNotice')}
          </Typography.Description>
        ) : confirmation.allowTaskWide ? (
          <Typography.Description>
            {t('phoneControl.confirmation.taskNotice')}
          </Typography.Description>
        ) : null}
        <Typography.Body selectable>{confirmation.summary}</Typography.Body>
        {screenshotBase64 ? (
          <GestureTargetPreview
            accessibilityLabel={t('phoneControl.overlay.preview')}
            screenshotBase64={screenshotBase64}
            start={targetPoint}
            end={targetPoint && targetEndPoint ? { ...targetPoint, ...targetEndPoint } : undefined}
          />
        ) : null}
        {targetDescription || transactionSummary ? (
          <ContentStack gap="tight">
            <Typography.Caption emphasis="medium">
              {t('phoneControl.confirmation.target', 'Target')}
            </Typography.Caption>
            {transactionSummary ? (
              <Typography.Body emphasis="strong" selectable>
                {transactionSummary}
              </Typography.Body>
            ) : null}
            {showTarget ? (
              <Typography.Compact selectable>{targetDescription}</Typography.Compact>
            ) : null}
          </ContentStack>
        ) : null}
      </SheetContent.Fields>
    </BottomSheet>
  );
}
