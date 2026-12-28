import { useAlert } from '@cherrystudio/ui/components';
import { useCallback } from 'react';

import { useI18n } from '@/frontend/i18n';

export type RemoteRiskConfirmationOptions = {
  title: string;
  description: string;
  onConfirm: () => Promise<void> | void;
};

/** Shared destructive confirmation dialog for elevated remote agent/session control changes. */
export function useConfirmRemoteRiskAction() {
  const { t } = useI18n();
  const { alert } = useAlert();

  return useCallback(
    ({ title, description, onConfirm }: RemoteRiskConfirmationOptions) => {
      alert.confirm({
        confirmLabel: t('agent.toolApproval.autoConfirmLabel'),
        description,
        onConfirm,
        role: 'destructive',
        title,
      });
    },
    [alert, t],
  );
}
