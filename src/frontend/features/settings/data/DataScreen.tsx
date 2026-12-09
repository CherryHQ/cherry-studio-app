import { Section, useAlert, useToast } from '@cherrystudio/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import {
  backupContentNoticeKey,
  formatStorageSize,
  useBackupErrorReporter,
} from '@/frontend/appShell/backup';
import { useBackendModule } from '@/frontend/data/BackendProvider';
import { useBackupState } from '@/frontend/hooks/useBackupState';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { CLOUD_BACKUP_SETTINGS_KEY } from './cloud';

const WORKING_STORAGE_SIZE_KEY = ['agent-working-storage-size'] as const;

/** Backup and local storage maintenance; the app-wide `BackupDialog` shows backup progress. */
export function DataScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const report = useBackupErrorReporter();
  const { backup, state } = useBackupState();
  const [clearing, setClearing] = useState(false);
  const busy = state.phase !== 'idle' || clearing;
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
    <SettingsScrollPage contentClassName="gap-6" headerProps={{ title: t('settings.data.title') }}>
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
          testID="settings-data-cloud-webdav"
          trailing={
            <Text className="text-muted-foreground">
              {cloudSettings?.webdav
                ? t('backup.cloud.configured')
                : t('backup.cloud.notConfigured')}
            </Text>
          }
        />
        <Section.Item
          label={t('backup.cloud.s3.title')}
          onPress={() => router.push('/settings/data/s3')}
          disabled={!available || busy}
          testID="settings-data-cloud-s3"
          trailing={
            <Text className="text-muted-foreground">
              {cloudSettings?.s3 ? t('backup.cloud.configured') : t('backup.cloud.notConfigured')}
            </Text>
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
      <StorageSection disabled={busy} onClearingChange={setClearing} />
    </SettingsScrollPage>
  );
}

function StorageSection({
  disabled,
  onClearingChange,
}: {
  disabled: boolean;
  onClearingChange: (clearing: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const report = useBackupErrorReporter();
  const agent = useBackendModule('agent');
  const queryClient = useQueryClient();
  const { data: size, refetch } = useQuery({
    queryKey: WORKING_STORAGE_SIZE_KEY,
    queryFn: () => agent.getWorkingStorageSize(),
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const clear = async () => {
    onClearingChange(true);
    try {
      await queryClient.cancelQueries({ queryKey: WORKING_STORAGE_SIZE_KEY });
      const before = await agent.getWorkingStorageSize();
      await agent.clearWorkingStorage();
      const after = await agent.getWorkingStorageSize();
      queryClient.setQueryData(WORKING_STORAGE_SIZE_KEY, after);
      toast.show({
        label: t('settings.data.runtimeCache.cleared', {
          size: formatStorageSize(Math.max(before - after, 0), t, i18n.language),
        }),
        variant: 'success',
      });
    } catch (error) {
      report(error);
      void refetch();
    } finally {
      onClearingChange(false);
    }
  };
  const confirm = () =>
    alert.confirm({
      confirmLabel: t('settings.data.runtimeCache.confirm'),
      description: t('settings.data.runtimeCache.confirmDescription'),
      role: 'destructive',
      title: t('settings.data.runtimeCache.confirmTitle'),
      onConfirm: () => void clear(),
    });

  return (
    <Section title={t('settings.data.storage')} footer={t('settings.data.runtimeCache.footer')}>
      <Section.Item
        label={t('settings.data.runtimeCache.clear')}
        onPress={confirm}
        showChevron={false}
        disabled={disabled}
        testID="settings-data-clear-runtime-cache"
        trailing={
          size === undefined ? undefined : (
            <Text className="text-muted-foreground">
              {formatStorageSize(size, t, i18n.language)}
            </Text>
          )
        }
      />
    </Section>
  );
}
