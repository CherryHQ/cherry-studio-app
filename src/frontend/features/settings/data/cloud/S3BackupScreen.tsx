import {
  Button,
  ContentState,
  Input,
  Section,
  TextField,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, View } from 'react-native';

import { useBackupErrorReporter } from '@/frontend/appShell/backup';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import { DEFAULT_S3_BACKUP_ROOT, type S3BackupConfigSummary } from '@/shared/contracts/backup';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';
import { CloudBackupListSection } from './CloudBackupListSection';
import { CLOUD_BACKUP_SETTINGS_KEY, cloudBackupListKey } from './cloudBackupQueryKeys';

function formRevisionKey(summary: S3BackupConfigSummary | null): string {
  if (!summary) return 'empty';
  return `${summary.endpoint}|${summary.region}|${summary.bucket}|${summary.accessKeyId}|${summary.root}|${summary.hasSecretAccessKey ? '1' : '0'}`;
}

export function S3BackupScreen() {
  const { t } = useTranslation();
  const { backup } = useBackupState();

  const settingsQuery = useQuery({
    queryKey: CLOUD_BACKUP_SETTINGS_KEY,
    queryFn: () => backup.getCloudSettings(),
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ title: t('backup.cloud.s3.title') }}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
    >
      {settingsQuery.isPending ? (
        <ContentState.Loading title={t('backup.cloud.loading')} />
      ) : settingsQuery.isError ? (
        <ContentState.Error
          primaryAction={{
            children: t('common.retry'),
            onPress: () => void settingsQuery.refetch(),
          }}
          title={t('backup.error.storage')}
        />
      ) : (
        <S3BackupForm
          key={formRevisionKey(settingsQuery.data.s3)}
          summary={settingsQuery.data.s3}
        />
      )}
    </SettingsScrollPage>
  );
}

function S3BackupForm({ summary }: { summary: S3BackupConfigSummary | null }) {
  const { t, i18n } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const report = useBackupErrorReporter();
  const queryClient = useQueryClient();
  const { backup, state } = useBackupState();

  const [endpoint, setEndpoint] = useState(summary?.endpoint ?? '');
  const [region, setRegion] = useState(summary?.region ?? '');
  const [bucket, setBucket] = useState(summary?.bucket ?? '');
  const [accessKeyId, setAccessKeyId] = useState(summary?.accessKeyId ?? '');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [root, setRoot] = useState(summary?.root ?? DEFAULT_S3_BACKUP_ROOT);

  const { isRunning: saving, run: runSave } = useAsyncAction();
  const { isRunning: testing, run: runTest } = useAsyncAction();
  const { isRunning: clearing, run: runClear } = useAsyncAction();
  const { isRunning: uploading, run: runUpload } = useAsyncAction();

  const isConfigured = summary !== null;
  const hasSavedSecret = summary?.hasSecretAccessKey ?? false;
  const normalizedDraftRoot = root.trim() || DEFAULT_S3_BACKUP_ROOT;
  const hasUnsavedChanges = summary
    ? endpoint.trim() !== summary.endpoint ||
      region.trim() !== summary.region ||
      bucket.trim() !== summary.bucket ||
      accessKeyId.trim() !== summary.accessKeyId ||
      normalizedDraftRoot !== summary.root ||
      secretAccessKey.length > 0
    : false;
  const busy = state.phase !== 'idle' || saving || testing || clearing || uploading;

  const dateFormatter = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const handleSave = () => {
    Keyboard.dismiss();
    void runSave(async ({ isCurrent }) => {
      try {
        const saved = await backup.saveS3Config({
          endpoint,
          region,
          bucket,
          accessKeyId,
          secretAccessKey: secretAccessKey.length > 0 ? secretAccessKey : undefined,
          root: normalizedDraftRoot,
        });
        if (!isCurrent()) return;
        setEndpoint(saved.endpoint);
        setRegion(saved.region);
        setBucket(saved.bucket);
        setAccessKeyId(saved.accessKeyId);
        setRoot(saved.root);
        setSecretAccessKey('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
          queryClient.invalidateQueries({ queryKey: cloudBackupListKey('s3') }),
        ]);
        toast.show({ label: t('backup.cloud.saved'), variant: 'success' });
      } catch (error) {
        if (isCurrent()) report(error);
      }
    });
  };

  const handleTest = () => {
    Keyboard.dismiss();
    void runTest(async ({ signal, isCurrent }) => {
      try {
        await backup.testS3Connection(
          {
            endpoint,
            region,
            bucket,
            accessKeyId,
            secretAccessKey: secretAccessKey.length > 0 ? secretAccessKey : undefined,
            root: normalizedDraftRoot,
          },
          signal,
        );
        if (isCurrent()) {
          toast.show({ label: t('backup.cloud.testSuccess'), variant: 'success' });
        }
      } catch (error) {
        if (isCurrent()) report(error);
      }
    });
  };

  const confirmClear = () => {
    alert.confirm({
      title: t('backup.cloud.clearTitle'),
      description: t('backup.cloud.clearDescription'),
      confirmLabel: t('common.clear'),
      role: 'destructive',
      onConfirm: () => {
        void runClear(async ({ isCurrent }) => {
          try {
            await backup.clearS3Config();
            if (!isCurrent()) return;
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
              queryClient.invalidateQueries({ queryKey: cloudBackupListKey('s3') }),
            ]);
            toast.show({ label: t('backup.cloud.cleared'), variant: 'success' });
          } catch (error) {
            if (isCurrent()) report(error);
          }
        });
      },
    });
  };

  const handleUpload = () => {
    Keyboard.dismiss();
    void runUpload(async ({ isCurrent }) => {
      try {
        await backup.uploadBackupToCloud('s3');
        if (!isCurrent()) return;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
          queryClient.invalidateQueries({ queryKey: cloudBackupListKey('s3') }),
        ]);
        toast.show({ label: t('backup.cloud.uploadSuccess'), variant: 'success' });
      } catch (error) {
        if (isCurrent()) report(error);
      }
    });
  };

  return (
    <>
      <View className="gap-4">
        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.endpointLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.endpointLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onChangeText={setEndpoint}
            placeholder="https://s3.us-east-1.amazonaws.com"
            testID="s3-input-endpoint"
            value={endpoint}
          />
        </TextField>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.regionLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.regionLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setRegion}
            placeholder="us-east-1 / auto"
            testID="s3-input-region"
            value={region}
          />
        </TextField>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.bucketLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.bucketLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setBucket}
            placeholder={t('backup.cloud.s3.bucketPlaceholder')}
            testID="s3-input-bucket"
            value={bucket}
          />
        </TextField>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.accessKeyIdLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.accessKeyIdLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setAccessKeyId}
            placeholder={t('backup.cloud.s3.accessKeyIdPlaceholder')}
            testID="s3-input-access-key"
            value={accessKeyId}
          />
        </TextField>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.secretAccessKeyLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.secretAccessKeyLabel')}
            onChangeText={setSecretAccessKey}
            placeholder={
              hasSavedSecret
                ? t('backup.cloud.secretSavedPlaceholder')
                : t('backup.cloud.s3.secretAccessKeyPlaceholder')
            }
            testID="s3-input-secret-key"
            type="password"
            value={secretAccessKey}
            visibilityAccessibilityLabels={{
              hide: t('backup.cloud.hideSecret'),
              show: t('backup.cloud.showSecret'),
            }}
          />
        </TextField>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.s3.rootLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.s3.rootLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setRoot}
            placeholder={DEFAULT_S3_BACKUP_ROOT}
            testID="s3-input-root"
            value={root}
          />
        </TextField>

        <View className="flex-row gap-3">
          <View className="flex-1">
            <Button
              disabled={busy}
              loading={saving}
              onPress={handleSave}
              testID="cloud-backup-save-s3"
            >
              {t('common.save')}
            </Button>
          </View>
          <View className="flex-1">
            <Button
              disabled={busy}
              loading={testing}
              onPress={handleTest}
              testID="cloud-backup-test-s3"
              variant="secondary"
            >
              {t('backup.cloud.testConnection')}
            </Button>
          </View>
        </View>

        {isConfigured ? (
          <Button
            disabled={busy}
            loading={clearing}
            onPress={confirmClear}
            testID="cloud-backup-clear-s3"
            variant="ghost"
          >
            {t('backup.cloud.clearConfig')}
          </Button>
        ) : null}
      </View>

      {isConfigured && !hasUnsavedChanges ? (
        <Section
          footer={
            summary?.lastBackupAt
              ? t('backup.cloud.lastBackupAt', {
                  time: dateFormatter.format(new Date(summary.lastBackupAt)),
                })
              : undefined
          }
          title={t('backup.cloud.actionsTitle')}
        >
          <Section.Item
            disabled={busy}
            label={t('backup.cloud.uploadNow')}
            onPress={handleUpload}
            showChevron={false}
            testID="cloud-backup-upload-s3"
          />
        </Section>
      ) : null}

      <CloudBackupListSection
        disabled={busy}
        hasUnsavedChanges={hasUnsavedChanges}
        isConfigured={isConfigured}
        provider="s3"
      />
    </>
  );
}
