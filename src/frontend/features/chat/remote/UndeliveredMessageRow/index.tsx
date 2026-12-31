import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  BottomSheet,
  Button,
  useToast,
  Typography,
  Glyph,
  SheetContent,
  ComposerNotice,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { feedbackDuration, useTransientValue } from '@cherrystudio/ui/utils';
import { useState } from 'react';

import { type ConversationFailure, ConversationReadError } from '@/frontend/appShell/conversation';
import {
  type ConversationInput,
  RemoteModelPicker,
  type UndeliveredMessage,
} from '@/frontend/appShell/conversation/remote';
import { useComposerPresentationActions } from '@/frontend/components/Composer';
import { useI18n } from '@/frontend/i18n';

import { conversationFailureKey } from '../../runtime/conversationFailure';

const REASON_KEYS = {
  changed: 'remoteAgent.undelivered.reason.changed',
  agentNoModel: 'remoteAgent.agentNoModel',
  agentUnavailable: 'remoteAgent.undelivered.reason.agentUnavailable',
  modelUnavailable: 'settings.model.unavailable',
  interrupted: 'remoteAgent.undelivered.reason.interrupted',
  connection: 'remoteAgent.undelivered.reason.connection',
  invalid: 'remoteAgent.undelivered.reason.invalid',
  deleted: 'remoteAgent.undelivered.reason.deleted',
  failed: 'remoteAgent.undelivered.reason.failed',
} as const;

/** One reason per failure family; `edit` marks failures that resending the same text cannot fix. */
function describe(message: UndeliveredMessage): {
  reason: keyof typeof REASON_KEYS;
  edit: boolean;
} {
  if (message.state === 'interrupted') return { reason: 'interrupted', edit: false };
  switch (message.failure?.code) {
    case 'conflict':
    case 'version-expired':
      return { reason: 'changed', edit: false };
    case 'model-unavailable':
      return { reason: 'modelUnavailable', edit: true };
    case 'agent-model-required':
      return { reason: 'agentNoModel', edit: false };
    case 'target-unavailable':
      return { reason: 'agentUnavailable', edit: false };
    case 'offline':
    case 'not-authorized':
    case 'needs-repair':
    case 'retired':
    case 'upgrade-required':
      return { reason: 'connection', edit: false };
    case 'invalid-input':
    case 'unsupported':
    case 'idempotency-conflict':
      return { reason: 'invalid', edit: true };
    case 'not-found':
      return { reason: 'deleted', edit: true };
    default:
      return { reason: 'failed', edit: false };
  }
}

function messageText(message: UndeliveredMessage) {
  return message.input.parts
    .flatMap((part) =>
      part.type === 'text'
        ? [part.text]
        : part.type === 'file'
          ? [part.filename ?? part.fileEntryId]
          : [],
    )
    .join('\n');
}

/**
 * The conversation's one undelivered message: why it was not delivered and the action that can
 * deliver it. Pending work is recovered silently by the journal and never appears here.
 */
export function UndeliveredMessageRow({
  agentAvatarUri,
  message,
  onEdit,
}: {
  agentAvatarUri?: string;
  message?: UndeliveredMessage;
  onEdit(input: ConversationInput): void | Promise<void>;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { runInputReplacement } = useComposerPresentationActions();
  // A resend replaces the record as soon as it is admitted; keep showing it until the outcome.
  const [resending, setResending] = useState<UndeliveredMessage>();
  const deliveredFeedback = useTransientValue<boolean>(feedbackDuration.delivered);
  const delivered = deliveredFeedback.value === true;
  const [details, setDetails] = useState(false);
  const [modelPickerFor, setModelPickerFor] = useState<UndeliveredMessage['id']>();

  const shown = resending ?? message;
  if (!shown) {
    return delivered ? (
      <ComposerNotice.Delivery state="delivered" label={t('remoteAgent.undelivered.delivered')} />
    ) : null;
  }
  const { reason, edit } = describe(shown);
  const modelRecovery = shown.resendWithModel;
  const isRetired =
    shown.resend.availability.state === 'disabled' &&
    (shown.resend.availability.reason === 'retired' ||
      shown.resend.availability.reason === 'needs-repair' ||
      shown.resend.availability.reason === 'not-authorized');
  const editLabel = t(
    modelRecovery?.defaultOnly
      ? 'remoteAgent.followAgentModel'
      : modelRecovery
        ? 'chat.model.select'
        : 'common.edit',
  );
  const editDisabled = !!resending || modelRecovery?.availability.state === 'disabled';
  const discardDisabled = !!resending || isRetired;
  const summary = t('remoteAgent.undelivered.summary', { reason: t(REASON_KEYS[reason]) });
  const text = messageText(shown);
  const resend = async (execute = () => shown.resend.execute(undefined)) => {
    deliveredFeedback.clear();
    setResending(shown);
    const result = await execute().finally(() => setResending(undefined));
    if (result.state === 'applied') deliveredFeedback.show(true);
    // Not admitted, so the original stays; a recorded rejection replaces it instead.
    else if (result.state === 'rejected' && !result.operationId)
      toast.show({ label: t(conversationFailureKey(result.failure)), variant: 'danger' });
  };
  const editText = async () => {
    if (modelRecovery?.defaultOnly) {
      await runInputReplacement(() => setDetails(true));
      return;
    }
    if (modelRecovery) {
      setDetails(false);
      await runInputReplacement(() => setModelPickerFor(shown.id));
      return;
    }
    try {
      await onEdit(shown.input);
      shown.discard();
      setDetails(false);
    } catch {
      toast.show({ label: t('remoteAgent.loadFailed'), variant: 'danger' });
    }
  };
  const discard = () => {
    setDetails(false);
    try {
      shown.discard();
    } catch (error) {
      toast.show({
        label: t(
          error instanceof ConversationReadError
            ? conversationFailureKey(error.failure)
            : 'remoteAgent.loadFailed',
        ),
        variant: 'danger',
      });
    }
  };

  return (
    <>
      <ComposerNotice.Delivery
        state="undelivered"
        detailsHint={t('remoteAgent.details')}
        label={summary}
        onDetails={() => void runInputReplacement(() => setDetails(true))}
        testID="undelivered-message"
      >
        {edit || modelRecovery ? (
          <Button size="xs" variant="ghost" disabled={editDisabled} onPress={editText}>
            <Button.Label numberOfLines={1}>{editLabel}</Button.Label>
          </Button>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            disabled={shown.resend.availability.state !== 'enabled' || !!resending}
            loading={!!resending}
            onPress={() => void resend()}
            testID="undelivered-message-resend"
          >
            <Button.Label numberOfLines={1}>{t('remoteAgent.undelivered.resend')}</Button.Label>
          </Button>
        )}
        <Button
          size="xs"
          variant="ghost"
          accessibilityLabel={t('remoteAgent.undelivered.discard')}
          disabled={discardDisabled}
          icon={<Glyph icon={XIcon} size="inherit" tone="muted" />}
          onPress={discard}
        />
      </ComposerNotice.Delivery>
      {!modelRecovery?.defaultOnly && modelRecovery?.availability.state === 'enabled' && (
        <RemoteModelPicker
          key={shown.id}
          open={modelPickerFor === shown.id}
          agent={modelRecovery.agent}
          agentAvatarUri={agentAvatarUri}
          confirmLabel={t('remoteAgent.undelivered.resend')}
          onClose={() => setModelPickerFor(undefined)}
          onSelect={(model) => {
            setModelPickerFor(undefined);
            void resend(() => modelRecovery.execute(model));
          }}
        />
      )}
      {details ? (
        <BottomSheet
          open
          onClose={() => setDetails(false)}
          title={modelRecovery?.defaultOnly ? editLabel : t('remoteAgent.undelivered.title')}
          size="medium"
          footer={
            <Inline align="stretch" gap="item">
              <ContentStack size="remaining">
                <Button variant="secondary" disabled={discardDisabled} onPress={discard}>
                  {t('remoteAgent.undelivered.discard')}
                </Button>
              </ContentStack>
              <ContentStack size="remaining">
                {modelRecovery?.defaultOnly ? (
                  <Button
                    disabled={editDisabled}
                    onPress={() => {
                      setDetails(false);
                      void resend(() => modelRecovery.execute(undefined));
                    }}
                  >
                    {t('remoteAgent.undelivered.resend')}
                  </Button>
                ) : (
                  <Button disabled={editDisabled} onPress={editText}>
                    {editLabel}
                  </Button>
                )}
              </ContentStack>
            </Inline>
          }
        >
          <SheetContent layout="details">
            <Typography.Body selectable>{text}</Typography.Body>
            <Typography.Description>
              {shown.failure
                ? t(conversationFailureKey(shown.failure))
                : t('remoteAgent.undelivered.interruptedDetail')}
            </Typography.Description>
            <FailureDetail failure={shown.failure} />
          </SheetContent>
        </BottomSheet>
      ) : null}
    </>
  );
}

/** Desktop diagnostics are shown verbatim only here, where the user asked for them. */
function FailureDetail({ failure }: { failure?: ConversationFailure }) {
  if (!failure?.detail) return null;
  return (
    <Typography.Caption selectable format="code">
      {[failure.detail.code, failure.detail.message].filter(Boolean).join('\n')}
    </Typography.Caption>
  );
}
