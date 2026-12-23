import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useDeleteProvider } from '@/frontend/data/providers/useDeleteProvider';
import type { Provider } from '@/shared/data/types/provider';

type UseProviderDeletionOptions = {
  dismissOnDeleteRequest?: boolean;
  onBeforeDismiss?: () => void;
};

/**
 * Deleting a provider from either the list or its edit screen. The edit screen
 * dismisses both record-bound routes immediately because neither remains valid;
 * the list stays mounted and lets the optimistic cache update remove its row.
 */
export function useProviderDeletion({
  dismissOnDeleteRequest = true,
  onBeforeDismiss,
}: UseProviderDeletionOptions = {}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { trigger: deleteProvider, isLoading: isDeleting } = useDeleteProvider();
  const requestDelete = useCallback(
    (provider: Provider) => {
      alert.confirm({
        confirmLabel: t('common.delete'),
        description: t('settings.provider.delete.message', { name: provider.name }),
        onConfirm: () => {
          // Left before the request resolves: the list has already dropped the
          // row optimistically, so staying would be sitting on a dead record.
          const deletion = deleteProvider({ params: { id: provider.id } });
          if (dismissOnDeleteRequest) {
            onBeforeDismiss?.();
            router.dismissTo('/settings/provider');
          }
          void deletion
            .then(() => {
              toast.show({ label: t('settings.provider.toast.deleted'), variant: 'success' });
            })
            .catch(() => {
              toast.show({ label: t('settings.provider.toast.deleteFailed'), variant: 'danger' });
            });
        },
        role: 'destructive',
        title: t('settings.provider.delete.title'),
      });
    },
    [alert, deleteProvider, dismissOnDeleteRequest, onBeforeDismiss, router, t, toast],
  );

  return {
    isDeleting,
    requestDelete,
  };
}
