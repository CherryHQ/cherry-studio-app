import { useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { AgentProtocolError, type AgentProtocol } from '@/shared/contracts/agent';

export type CompactContext = () => ReturnType<AgentProtocol['compactContext']>;

export function useContextCompaction() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { run, isRunning } = useAsyncAction();
  const compact = useCallback(
    (action: CompactContext, retry?: () => void | Promise<void>) =>
      run(async ({ isCurrent }) => {
        try {
          const result = await action();
          if (!isCurrent()) return false;
          switch (result) {
            case 'compacted':
              if (retry) await retry();
              else toast.show({ label: t('chat.compaction.compacted_plain'), variant: 'success' });
              return true;
            case 'unchanged':
              toast.show({ label: t('chat.compaction.unchanged') });
              break;
            case 'unavailable':
              toast.show({ label: t('chat.compaction.unavailable'), variant: 'danger' });
              break;
            case 'failed':
              toast.show({ label: t('chat.compaction.failed'), variant: 'danger' });
              break;
          }
        } catch (error) {
          if (!isCurrent()) return false;
          const code = error instanceof AgentProtocolError ? error.view.code : undefined;
          if (code === 'SESSION_BUSY') toast.show({ label: t('chat.compaction.unavailable') });
          else if (code !== 'CANCELLED')
            toast.show({ label: t('chat.compaction.failed'), variant: 'danger' });
        }
        return false;
      }),
    [run, t, toast],
  );
  return { compact, isCompacting: isRunning };
}
