import { Button, RecoveryNotice } from '@cherrystudio/ui/components';
import { ActionRow } from '@cherrystudio/ui/layout';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackupReminder } from '@/frontend/appShell/backup';

export const BackupReminderBanner = memo(function BackupReminderBanner({
  sessionId,
}: {
  sessionId: string;
}) {
  const { t } = useTranslation();
  const { shouldRemind, reason, turnCount, dismiss, openBackupSettings } =
    useBackupReminder(sessionId);
  if (!shouldRemind) return null;
  return (
    <RecoveryNotice
      variant="card"
      tone="warning"
      testID="chat-backup-reminder"
      message={t(
        reason === 'session' ? 'backup.reminder.sessionTurns' : 'backup.reminder.totalTurns',
        { count: turnCount },
      )}
      actions={
        <ActionRow>
          <Button
            size="xs"
            variant="secondary"
            testID="chat-backup-reminder-action"
            onPress={openBackupSettings}
          >
            {t('backup.warning.goToBackup')}
          </Button>
          <Button size="xs" variant="ghost" testID="chat-backup-reminder-dismiss" onPress={dismiss}>
            {t('backup.warning.later')}
          </Button>
        </ActionRow>
      }
    />
  );
});
