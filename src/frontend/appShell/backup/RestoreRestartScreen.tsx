import { Typography } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useStartupReadyAfterFrames } from '@/frontend/appShell/startup';

import { getBackupStorage } from '../../../../modules/backup-storage';

const RESTART_FALLBACK_MS = 5000;

export function RestoreRestartScreen() {
  const { t } = useTranslation();
  const reportReady = useStartupReadyAfterFrames();
  const [native] = useState(() => (Platform.OS === 'android' ? getBackupStorage() : null));
  const [showManual, setShowManual] = useState(!native?.restartAfterRestore);
  const requested = useRef(false);

  useEffect(() => {
    if (!native?.restartAfterRestore) return;
    const fallback = setTimeout(() => setShowManual(true), RESTART_FALLBACK_MS);
    if (!requested.current) {
      requested.current = true;
      void native.restartAfterRestore().catch(() => setShowManual(true));
    }
    return () => clearTimeout(fallback);
  }, [native]);

  return (
    <StateRegion
      placement="centeredScreen"
      spacing="wide"
      gap="group"
      accessibilityLiveRegion="polite"
      onLayout={reportReady}
    >
      <Typography.SubsectionTitle align="center">
        {t(showManual ? 'backup.restart.title' : 'backup.restart.automatic')}
      </Typography.SubsectionTitle>
      {showManual && (
        <Typography.Body align="center" tone="muted">
          {t(Platform.OS === 'android' ? 'backup.restart.android' : 'backup.restart.description')}
        </Typography.Body>
      )}
    </StateRegion>
  );
}
