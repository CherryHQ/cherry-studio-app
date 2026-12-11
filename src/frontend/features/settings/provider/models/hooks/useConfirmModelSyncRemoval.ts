import { useAlert } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { Model, UniqueModelId } from '@/shared/data/types/model';

export function useConfirmModelSyncRemoval() {
  const { alert } = useAlert();
  const { t } = useTranslation();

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
