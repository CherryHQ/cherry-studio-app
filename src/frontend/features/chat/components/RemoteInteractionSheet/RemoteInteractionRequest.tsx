import { BottomSheet, ContentState } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type {
  ConversationInteraction,
  useConversationResourceValue,
} from '@/frontend/appShell/conversation';

import { RemoteInteractionSheet } from './RemoteInteractionSheet';

const ignoreClose = () => undefined;

export function RemoteInteractionRequest({
  interaction,
  input,
  open,
}: {
  interaction: ConversationInteraction;
  input: ReturnType<typeof useConversationResourceValue>;
  open: boolean;
}) {
  const { t } = useTranslation();
  const action = interaction.respond;
  if (input.data?.kind === 'interaction-form') {
    return (
      <RemoteInteractionSheet
        key={JSON.stringify([
          interaction.execution,
          interaction.id,
          interaction.input.kind === 'deferred' ? interaction.input.key : null,
        ])}
        form={input.data.form}
        open={open}
        disabled={!open || action?.availability.state !== 'enabled'}
        onRespond={async (response) => {
          if (!open || action?.availability.state !== 'enabled') return 'rejected';
          const result = await action.execute(response);
          return result.state === 'applied' || result.state === 'pending'
            ? result.state
            : 'rejected';
        }}
      />
    );
  }
  if (!open) return null;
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
