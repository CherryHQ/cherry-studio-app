import { useAlert } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { KeyboardController } from 'react-native-keyboard-controller';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { UuRemoteTarget, UuRemoteWindowMode } from '@/shared/contracts/uuRemote';

import { useUuRemoteFeedback } from './useUuRemoteFeedback';

export function useUuRemoteAction(prepare?: (signal: AbortSignal) => Promise<boolean>) {
  const uuRemote = useBackendModule('uuRemote');
  const { alert } = useAlert();
  const { t } = useTranslation();
  const showError = useUuRemoteFeedback();
  const { isRunning: isOpening, run: runAction } = useAsyncAction();

  function reportError(error: unknown, target?: UuRemoteTarget) {
    showError(error, target ? () => open(target, 'fullscreen') : undefined);
  }

  async function run(target: UuRemoteTarget, operation: () => Promise<unknown>) {
    const outcome = await runAction(async ({ signal }) => {
      if (prepare && !(await prepare(signal))) return;
      if (signal.aborted) return;
      await KeyboardController.dismiss();
      if (signal.aborted) return;
      await operation();
    });
    if (outcome.status === 'failed') {
      reportError(outcome.error, target);
    }
  }

  function bind(target: UuRemoteTarget, mode: UuRemoteWindowMode = 'pip') {
    alert.confirm({
      title: t('uuRemote.bind.title'),
      description: t('uuRemote.bind.description'),
      confirmLabel: t('uuRemote.bind.action'),
      onConfirm: () => run(target, () => uuRemote.bind(target, mode)),
    });
  }

  function open(target: UuRemoteTarget, mode: UuRemoteWindowMode = 'pip') {
    return run(target, async () => {
      if ((await uuRemote.open(target, mode)) === 'binding-required') bind(target, mode);
    });
  }

  return { open, bind, isOpening, reportError };
}
