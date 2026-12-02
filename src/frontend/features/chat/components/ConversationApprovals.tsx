import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import {
  type ConversationSnapshot,
  useConversationResourceValue,
} from '@/frontend/appShell/conversation';
import { useQuery } from '@/frontend/data';

import { RemoteInteractionRequest } from './RemoteInteractionSheet';
import { ToolApprovalSheet, type ToolApprovalRespondInput } from './ToolApprovalSheet';

/**
 * The sheet consumes a bound decision and its input, never a connection or protocol method.
 * Questions have their own sheet; a leading question also holds back later approvals.
 */
export function ConversationApprovals({ snapshot }: { snapshot: ConversationSnapshot }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const pending = snapshot.interactions.find((item) => item.state === 'pending');
  const retired = snapshot.freshness.state === 'retired';
  const interaction = retired || pending?.kind === 'question' ? undefined : pending;
  const healthDataSharing = interaction?.healthDataSharing;
  const recipient = useQuery('/providers/:id', {
    enabled: Boolean(healthDataSharing?.providerId),
    params: { id: healthDataSharing?.providerId ?? '' },
  });
  const input = useConversationResourceValue(interaction?.input, retired);
  const isOpen = Boolean(interaction) && snapshot.freshness.state === 'current';
  const isForm = Boolean(
    interaction && (interaction.hasForm || input.data?.kind === 'interaction-form'),
  );
  const canRespond =
    !isForm && isOpen && interaction?.respond?.availability.state === 'enabled' && input.isSuccess;
  const respond = async ({ approvalId, approved }: ToolApprovalRespondInput) => {
    if (!canRespond || interaction?.id !== approvalId) return;
    const result = await interaction.respond!.execute({ kind: approved ? 'approve' : 'deny' });
    if (result.state === 'rejected' || result.state === 'interrupted')
      toast.show({ label: t('chat.tool.approval.failed'), variant: 'danger' });
  };

  return (
    <>
      <RemoteInteractionRequest
        interaction={isForm ? interaction : undefined}
        input={input}
        open={isForm && isOpen}
      />
      <ToolApprovalSheet
        approvals={
          interaction && !isForm
            ? [
                {
                  approvalId: interaction.id,
                  displayName: interaction.title,
                  toolName: interaction.toolName,
                  input: input.data?.kind === 'json' ? input.data.value : undefined,
                },
              ]
            : []
        }
        isOpen={!isForm && isOpen}
        canRespond={canRespond}
        canApprove={!healthDataSharing || Boolean(recipient.data)}
        onRespond={respond}
      >
        {!isForm && healthDataSharing && recipient.data ? (
          <Text className="text-base text-foreground">
            {t('health.sharingConsent', { provider: recipient.data.name })}
          </Text>
        ) : null}
        {!isForm && healthDataSharing && !recipient.data ? (
          recipient.isPending && healthDataSharing.providerId ? (
            <ContentState.Loading title={t('remoteAgent.loading')} />
          ) : (
            <ContentState.Error
              title={t('health.recipientUnavailable')}
              primaryAction={
                healthDataSharing.providerId
                  ? { children: t('common.retry'), onPress: () => void recipient.refetch() }
                  : undefined
              }
            />
          )
        ) : null}
        {!isForm && input.isPending && interaction ? (
          <ContentState.Loading title={t('remoteAgent.loading')} />
        ) : null}
        {!isForm && input.isError ? (
          <ContentState.Error
            title={t('remoteAgent.interactionUnavailable')}
            primaryAction={{ children: t('common.retry'), onPress: input.refetch }}
          />
        ) : null}
      </ToolApprovalSheet>
    </>
  );
}
