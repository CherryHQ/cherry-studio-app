import { useAlert, useToast } from '@cherrystudio/ui/components';

import { useMutation } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';

export function useRemoveVideoReceipt(id: string, onRemoved: () => void) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { run, isRunning } = useAsyncAction({ mode: 'drop', resetKey: id });
  const { trigger } = useMutation('DELETE', '/creations/:id');
  function confirm() {
    alert.confirm({
      title: t('videoStudio.removeHistory'),
      description: t('videoStudio.removeHistoryHint'),
      confirmLabel: t('common.delete'),
      role: 'destructive',
      onConfirm: async () => {
        const outcome = await run(() => trigger({ params: { id } }));
        if (outcome.status === 'completed') onRemoved();
        if (outcome.status === 'failed')
          toast.show({ label: t('videoStudio.removeHistoryFailed'), variant: 'danger' });
      },
    });
  }
  return { confirm, isRunning };
}
