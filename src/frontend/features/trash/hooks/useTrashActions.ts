import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useMutation } from '@/frontend/data/hooks';
import type { TrashItem } from '@/shared/data/api/schemas/trash';

const refresh = ['/trash', '/trash/summary'];

/** Trash restore/delete/empty decisions with confirmation and feedback. */
export function useTrashActions() {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const restoreMutation = useMutation('POST', '/trash/:kind/:id/restore', { refresh });
  const deleteMutation = useMutation('DELETE', '/trash/:kind/:id', { refresh });
  const emptyMutation = useMutation('DELETE', '/trash', { refresh });

  async function perform(operation: () => Promise<unknown>, success: string) {
    try {
      await operation();
      toast.show({ label: success, variant: 'success' });
    } catch {
      toast.show({ label: t('trash.actionFailed'), variant: 'danger' });
    }
  }

  function restore(item: TrashItem) {
    return perform(
      () => restoreMutation.trigger({ params: { kind: item.kind, id: item.id } }),
      t('trash.restored'),
    );
  }

  function requestDelete(item: TrashItem) {
    const name =
      item.kind === 'session' && !item.title.trim() ? t('session.list.untitled') : item.title;
    const description =
      item.kind === 'agent' && item.sessionCount && item.sessionCount > 0
        ? t('trash.deleteAgentWithSessionsDescription', { name, count: item.sessionCount })
        : t('trash.deleteDescription', { name });
    alert.confirm({
      title: t('trash.deleteTitle'),
      description,
      confirmLabel: t('trash.deletePermanently'),
      role: 'destructive',
      onConfirm: () => {
        void perform(
          () => deleteMutation.trigger({ params: { kind: item.kind, id: item.id } }),
          t('trash.deleted'),
        );
      },
    });
  }

  function requestEmpty() {
    alert.confirm({
      title: t('trash.emptyAll'),
      description: t('trash.emptyDescription'),
      confirmLabel: t('trash.deletePermanently'),
      role: 'destructive',
      onConfirm: () => {
        void perform(() => emptyMutation.trigger(), t('trash.emptied'));
      },
    });
  }

  return {
    restore,
    requestDelete,
    requestEmpty,
    isPending: restoreMutation.isLoading || deleteMutation.isLoading || emptyMutation.isLoading,
  };
}
