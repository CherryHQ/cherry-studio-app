import { Button, RecoveryNotice, Section, Typography } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  backupContentNoticeKey,
  useBackupErrorReporter,
  useBackupReminder,
} from '@/frontend/appShell/backup';
import { useBackupState } from '@/frontend/hooks/useBackupState';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { CLOUD_BACKUP_SETTINGS_KEY } from './cloud';
import { LocalStorageSection } from './LocalStorageSection';

/** Local storage overview, backup, and conversation import; `BackupDialog` shows backup progress. */
export function DataScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const report = useBackupErrorReporter();
  const { backup, state } = useBackupState();
  const [clearing, setClearing] = useState(false);
  const busy = state.phase !== 'idle' || clearing;
  const reminder = useBackupReminder();
  const available = backup.isAvailable();
  const { data: cloudSettings } = useQuery({
    queryKey: CLOUD_BACKUP_SETTINGS_KEY,
    queryFn: () => backup.getCloudSettings(),
    enabled: available,
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const create = () => {
    void backup.createBackup().catch(report);
  };
  const select = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (!result.canceled) {
        const { uri } = result.assets[0];
        try {
          await backup.prepareRestore(uri);
        } finally {
          // DocumentPicker was asked for a cache copy; never unlink a user's source document.
          if (uri.startsWith(Paths.cache.uri)) {
            try {
              const file = new File(uri);
              if (file.exists) file.delete();
            } catch {
              /* A cache cleanup failure must not change the import outcome. */
            }
          }
        }
      }
    } catch (error) {
      report(error);
    }
  };

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.data.title') }}>
      <RecoveryNotice
        variant="card"
        tone="warning"
        testID="settings-data-uninstall-warning"
        message={
          reminder.shouldRemind
            ? t('backup.reminder.dataTurns', { count: reminder.turnCount })
            : t(available ? 'backup.warning.manualBackup' : 'backup.warning.localOnly')
        }
        actions={
          reminder.shouldRemind ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={!available || busy}
              onPress={create}
              testID="settings-data-backup-now"
            >
              {t('backup.create')}
            </Button>
          ) : null
        }
      />
      <LocalStorageSection disabled={busy} onClearingChange={setClearing} />
      <Section
        title={t('backup.title')}
        footer={t(available ? backupContentNoticeKey() : 'backup.unavailable')}
      >
        <Section.Item
          label={t('backup.create')}
          onPress={create}
          showChevron={false}
          disabled={!available || busy}
        />
        <Section.Item
          label={t('backup.select')}
          onPress={() => void select()}
          showChevron={false}
          disabled={!available || busy}
        />
      </Section>
      <Section title={t('backup.cloud.title')} footer={t('backup.cloud.footer')}>
        <Section.Item
          label={t('backup.cloud.webdav.title')}
          onPress={() => router.push('/settings/data/webdav')}
          disabled={!available || busy}
          showChevron
          testID="settings-data-cloud-webdav"
          trailing={
            cloudSettings?.webdav ? (
              <Typography.Span tone="muted">{t('backup.cloud.configured')}</Typography.Span>
            ) : undefined
          }
        />
        <Section.Item
          label={t('backup.cloud.s3.title')}
          onPress={() => router.push('/settings/data/s3')}
          disabled={!available || busy}
          showChevron
          testID="settings-data-cloud-s3"
          trailing={
            cloudSettings?.s3 ? (
              <Typography.Span tone="muted">{t('backup.cloud.configured')}</Typography.Span>
            ) : undefined
          }
        />
      </Section>
      <Section title={t('settings.data.import')}>
        <Section.Item
          label={t('settings.data.deepseek.title')}
          onPress={() => router.push('/settings/data/deepseek')}
          disabled={busy}
        />
      </Section>
    </SettingsScrollPage>
  );
}
