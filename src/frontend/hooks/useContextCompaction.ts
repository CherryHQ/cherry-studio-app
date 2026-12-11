import { useToast } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { AgentProtocolError } from '@/shared/contracts/agent';

export function useContextCompaction(
  onCompact: () => Promise<unknown> | void,
  { disabled, onCompacted }: { disabled?: boolean; onCompacted?: () => void } = {},
) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isRunning, run } = useAsyncAction();

  async function compact() {
    if (disabled) return;
    const outcome = await run(() => onCompact());
    if (outcome.status === 'completed') {
      if (outcome.value === 'compacted') {
        onCompacted?.();
        toast.show({ label: t('chat.compaction.compacted_plain'), variant: 'success' });
      } else if (outcome.value === 'unchanged') {
        toast.show({ label: t('chat.compaction.unchanged') });
      } else if (outcome.value === 'unavailable') {
        toast.show({ label: t('chat.compaction.unavailable'), variant: 'danger' });
      }
    } else if (outcome.status === 'failed') {
      const error = outcome.error;
      let messageKey = 'chat.compaction.failed';
      if (error instanceof AgentProtocolError) {
        if (error.view.code === 'CANCELLED') return;
        if (error.view.code === 'SESSION_BUSY') {
          toast.show({ label: t('chat.compaction.unavailable') });
          return;
        }
        const reason = error.view.failure?.reasonCode;
        if (reason !== 'unknown') messageKey = aiFailureReasonTitleKey(reason) ?? messageKey;
      }
      toast.show({ label: t(messageKey), variant: 'danger' });
    }
  }

  return { isCompacting: isRunning, onPress: () => void compact() };
}
