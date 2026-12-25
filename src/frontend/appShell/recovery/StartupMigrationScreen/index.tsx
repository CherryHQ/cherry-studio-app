import { ProgressPage } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';

import { getAppLogo } from '@/frontend/appShell/branding';
import { useStartupReadyAfterFrames } from '@/frontend/appShell/startup';
import { useI18n } from '@/frontend/i18n';

const FALLBACK_COPY = {
  'recovery.migrating.description':
    'Optimizing your conversations and data. Keep Cherry Studio open while this finishes.',
  'recovery.migrating.preparing': 'Preparing local database…',
  'recovery.migrating.resumeHint': 'Progress is saved safely if interrupted.',
  'recovery.migrating.title': 'Updating local data',
} as const;

export function StartupMigrationScreen({
  progress,
}: {
  progress: { completed: number; total: number };
}) {
  const reportReady = useStartupReadyAfterFrames();
  const { t, ready } = useI18n();
  const translate = (key: keyof typeof FALLBACK_COPY) => (ready ? t(key) : FALLBACK_COPY[key]);
  const theme = useProductColorScheme();
  const logo = getAppLogo(theme);

  const title = translate('recovery.migrating.title');
  const description = translate('recovery.migrating.description');
  const preparingLabel = translate('recovery.migrating.preparing');
  const resumeHint = translate('recovery.migrating.resumeHint');

  const percent =
    progress.total > 0 ? Math.floor((progress.completed / progress.total) * 100) : null;

  return (
    <ProgressPage
      onLayout={reportReady}
      title={title}
      description={description}
      logo={logo}
      percent={percent}
      preparingLabel={preparingLabel}
      resumeHint={resumeHint}
    />
  );
}
