import { BottomSheet, ContentState } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  ConversationInteraction,
  useConversationResourceValue,
} from '@/frontend/appShell/conversation';

import { RemoteInteractionSheet } from './RemoteInteractionSheet';
import type { FormSubmission } from './useRemoteInteractionForm';

const ignoreClose = () => undefined;

type FormRequest = {
  key: string;
  form: Extract<
    NonNullable<ReturnType<typeof useConversationResourceValue>['data']>,
    { kind: 'interaction-form' }
  >['form'];
  onRespond(response: FormSubmission): Promise<'applied' | 'pending' | 'rejected'>;
};

export function RemoteInteractionRequest({
  interaction,
  input,
  open,
}: {
  interaction?: ConversationInteraction;
  input: ReturnType<typeof useConversationResourceValue>;
  open: boolean;
}) {
  const { t } = useTranslation();
  const action = interaction?.respond;
  const request: FormRequest | undefined =
    interaction && input.data?.kind === 'interaction-form'
      ? {
          key: JSON.stringify([
            interaction.execution,
            interaction.id,
            interaction.input.kind === 'deferred' ? interaction.input.key : null,
          ]),
          form: input.data.form,
          onRespond: async (response) => {
            if (!open || action?.availability.state !== 'enabled') return 'rejected';
            const result = await action.execute(response);
            return result.state === 'applied' || result.state === 'pending'
              ? result.state
              : 'rejected';
          },
        }
      : undefined;
  // Keep the last request mounted until the closing transition settles via onClosed.
  const [lastRequest, setLastRequest] = useState(request);
  if (request && (request.key !== lastRequest?.key || request.form !== lastRequest.form)) {
    setLastRequest(request);
  }
  const shown = request ?? lastRequest;

  if (shown) {
    const active = shown === request;
    return (
      <RemoteInteractionSheet
        key={shown.key}
        form={shown.form}
        open={open && active}
        disabled={!open || !active || action?.availability.state !== 'enabled'}
        onClosed={() => {
          if (!request) {
            setLastRequest((current) => (current?.key === shown.key ? undefined : current));
          }
        }}
        onRespond={shown.onRespond}
      />
    );
  }
  if (!interaction || !open) return null;
  return (
    <BottomSheet
      dismissible={false}
      onClose={ignoreClose}
      open
      size="compact"
      title={interaction.title}
    >
      {input.isPending ? (
        <ContentState.Loading title={t('remoteAgent.loading')} />
      ) : (
        <ContentState.Error
          title={t('remoteAgent.interactionUnavailable')}
          primaryAction={
            input.isError ? { children: t('common.retry'), onPress: input.refetch } : undefined
          }
        />
      )}
    </BottomSheet>
  );
}
