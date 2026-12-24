import { useAlert } from '@cherrystudio/ui/components';
import { useCallback } from 'react';

import { useAsyncAction } from './useAsyncAction';

type Removal = {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<unknown>;
};

// The domain owns protection checks, rollback and error labels. Only the confirmed
// operation gets a slot. A second tap cannot enqueue another removal.
export function useConfirmRemoval() {
  const { alert } = useAlert();
  const { run, getState, isRunning } = useAsyncAction();
  const isPending = useCallback(() => getState().status === 'running', [getState]);
  const confirmRemoval = useCallback(
    ({ onConfirm, ...labels }: Removal) => {
      if (isPending()) return;
      alert.confirm({
        ...labels,
        role: 'destructive',
        onConfirm: () => {
          void run(onConfirm);
        },
      });
    },
    [alert, isPending, run],
  );
  return { confirmRemoval, isRemoving: isRunning, isPending };
}
