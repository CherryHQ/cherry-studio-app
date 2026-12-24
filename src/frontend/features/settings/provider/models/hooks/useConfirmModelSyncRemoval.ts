import { useAlert } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { Model, UniqueModelId } from '@/shared/data/types/model';

export function useConfirmModelSyncRemoval() {
  const { alert } = useAlert();
  const { t } = useI18n();

  return ({
    confirmLabel,
    missing,
    onConfirm,
    selectedIds,
  }: {
    confirmLabel: string;
    missing: readonly Model[] | undefined;
    onConfirm: () => Promise<void>;
    selectedIds: ReadonlySet<UniqueModelId>;
  }) => {
    const count = missing?.filter((model) => selectedIds.has(model.id)).length ?? 0;
    if (count === 0) {
      void onConfirm();
      return;
    }
    alert.confirm({
      confirmLabel,
      description: t('settings.provider.models.syncRemoveMessage', { count }),
      onConfirm,
      title: t('settings.provider.models.syncRemoveTitle'),
    });
  };
}
