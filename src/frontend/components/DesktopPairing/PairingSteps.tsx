import { Verification } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { DesktopPairingProgress } from '@/shared/contracts/desktopConnections';

type PairingStepsProps = {
  progress: readonly DesktopPairingProgress[];
  complete: boolean;
  failed?: boolean;
  detailed?: boolean;
};

export function PairingSteps({ progress, complete, failed, detailed }: PairingStepsProps) {
  const { t } = useI18n();
  return (
    <Verification.Steps
      title={detailed ? t('settings.deviceConnections.pairing.progress') : undefined}
      steps={progress.map(({ stage }, index) => {
        const done = complete || index < progress.length - 1;
        return {
          id: stage,
          label: t(`settings.deviceConnections.pairing.step.${stage}`),
          status: done ? 'done' : failed ? 'failed' : 'current',
          description: detailed
            ? t(
                done
                  ? 'common.done'
                  : failed
                    ? 'settings.deviceConnections.pairing.failed'
                    : 'settings.deviceConnections.pairing.inProgress',
              )
            : undefined,
        };
      })}
    />
  );
}
