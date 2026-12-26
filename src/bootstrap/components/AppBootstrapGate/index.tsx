import { type PropsWithChildren, useMemo } from 'react';

import { StartupFailureScreen, StartupMigrationScreen } from '@/frontend/appShell/recovery';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import { BackupError } from '@/shared/contracts/backup';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import { installationAccount } from '../../profile/installationAccount';
import { createRecoveryDiagnosticsUploader } from '../../runtime/recoveryDiagnostics';
import { useAppBootstrapState } from '../AppBootstrapProvider';

export function AppBootstrapGate({ children }: PropsWithChildren) {
  const state = useAppBootstrapState();
  const startupError =
    state.status === 'error' &&
    !(state.error instanceof BackupError && state.error.code === 'restart-required')
      ? state.error
      : undefined;
  const onReportDiagnostics = useMemo(
    () =>
      startupError ? createRecoveryDiagnosticsUploader('startup_failed', startupError) : undefined,
    [startupError],
  );

  if (state.status === 'loading') {
    return null;
  }

  if (state.status === 'migrating') {
    return <StartupMigrationScreen progress={state.migrationProgress} />;
  }

  if (state.status === 'error') {
    if (state.error instanceof BackupError && state.error.code === 'restart-required') {
      return <RestoreRestartScreen />;
    }
    // Throwing here would crash on every launch; the failure is already logged.
    return (
      <StartupFailureScreen
        error={state.error}
        onReportDiagnostics={onReportDiagnostics}
        onRetry={state.retry}
        onSignOut={isEnterpriseProfile() ? () => void installationAccount().signOut() : undefined}
      />
    );
  }

  return <BackupRestartGate>{children}</BackupRestartGate>;
}

function BackupRestartGate({ children }: PropsWithChildren) {
  const { state } = useBackupState();
  return state.phase === 'restart-required' ? <RestoreRestartScreen /> : children;
}

function RestoreRestartScreen() {
  const { RestoreRestartScreen: Screen }: typeof import('@/frontend/appShell/backup') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the restart screen is only needed after a restore requests it
    require('@/frontend/appShell/backup');
  return <Screen />;
}
