import { Verification } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { DesktopPairingProgress } from '@/shared/contracts';

type PairingStepsProps = {
  progress: readonly DesktopPairingProgress[];
  complete: boolean;
  failed?: boolean;
  detailed?: boolean;
};

export function PairingSteps({ progress, complete, failed, detailed }: PairingStepsProps) {
  const { t } = useTranslation();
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
