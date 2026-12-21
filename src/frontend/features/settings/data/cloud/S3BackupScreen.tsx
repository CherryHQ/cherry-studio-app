import {
  Button,
  ContentState,
  Input,
  Section,
  TextField,
  useAlert,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, CardContainer, ActionRow } from '@cherrystudio/ui/layout';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useBackupErrorReporter, useRecordBackupCompletion } from '@/frontend/appShell/backup';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  DEFAULT_S3_BACKUP_ROOT,
  normalizeCloudBackupServerUrl,
  type S3BackupConfigSummary,
} from '@/shared/contracts/backup';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';
import { CloudBackupListSection } from './CloudBackupListSection';
import { CLOUD_BACKUP_SETTINGS_KEY, persistCloudBackupChange } from './cloudBackupQueryKeys';

function formatHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host || rawUrl;
  } catch {
    return rawUrl;
  }
}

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
      gap="section"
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
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const recordCompletion = useRecordBackupCompletion();
  const report = useBackupErrorReporter();
  const queryClient = useQueryClient();
  const { backup, state } = useBackupState();

  const [endpoint, setEndpoint] = useState(summary?.endpoint ?? '');
  const [region, setRegion] = useState(summary?.region ?? '');
  const [bucket, setBucket] = useState(summary?.bucket ?? '');
  const [accessKeyId, setAccessKeyId] = useState(summary?.accessKeyId ?? '');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [root, setRoot] = useState(
    summary ? (summary.root === '' ? '/' : summary.root) : DEFAULT_S3_BACKUP_ROOT,
  );
  const [isEditing, setIsEditing] = useState(false);

  const { isRunning: saving, run: runSave } = useAsyncAction();
  const { isRunning: testing, run: runTest } = useAsyncAction();
  const { isRunning: clearing, run: runClear } = useAsyncAction();
  const { isRunning: uploading, run: runUpload } = useAsyncAction();

  const isConfigured = summary !== null;
  const canReuseSavedSecret =
    summary?.hasSecretAccessKey &&
    normalizeCloudBackupServerUrl(endpoint) === summary.endpoint &&
    accessKeyId.trim() === summary.accessKeyId;
  const busy = state.phase !== 'idle' || saving || testing || clearing || uploading;

  const handleCancel = () => {
    Keyboard.dismiss();
    setEndpoint(summary?.endpoint ?? '');
    setRegion(summary?.region ?? '');
    setBucket(summary?.bucket ?? '');
    setAccessKeyId(summary?.accessKeyId ?? '');
    setRoot(summary ? (summary.root === '' ? '/' : summary.root) : DEFAULT_S3_BACKUP_ROOT);
    setSecretAccessKey('');
    setIsEditing(false);
  };

  const handleSave = () => {
    Keyboard.dismiss();
    void runSave(async ({ isCurrent }) => {
      try {
        const saved = await persistCloudBackupChange(
          backup.saveS3Config({
            endpoint,
            region,
            bucket,
            accessKeyId,
            secretAccessKey: secretAccessKey.length > 0 ? secretAccessKey : undefined,
            root,
          }),
          queryClient,
          's3',
        );
        if (!isCurrent()) return;
        setEndpoint(saved.endpoint);
        setRegion(saved.region);
        setBucket(saved.bucket);
        setAccessKeyId(saved.accessKeyId);
        setRoot(saved.root === '' ? '/' : saved.root);
        setSecretAccessKey('');
        setIsEditing(false);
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
            root,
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
            await persistCloudBackupChange(backup.clearS3Config(), queryClient, 's3');
            if (!isCurrent()) return;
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
        await persistCloudBackupChange(backup.uploadBackupToCloud('s3'), queryClient, 's3');
        recordCompletion();
        if (!isCurrent()) return;
        toast.show({ label: t('backup.cloud.uploadSuccess'), variant: 'success' });
      } catch (error) {
        if (isCurrent()) report(error);
      }
    });
  };

  if (isConfigured && !isEditing) {
    return (
      <>
        <Button
          disabled={busy}
          loading={uploading}
          onPress={handleUpload}
          testID="cloud-backup-upload-s3"
        >
          {t('backup.cloud.uploadNow')}
        </Button>

        <CloudBackupListSection disabled={busy} provider="s3" revision={summary.revision} />

        <Section title={t('backup.cloud.connectionTitle')}>
          <Section.Item
            description={
              summary.root
                ? `${formatHost(summary.endpoint)} · ${summary.root}`
                : formatHost(summary.endpoint)
            }
            disabled={busy}
            label={summary.bucket}
            onPress={() => setIsEditing(true)}
            showChevron
            testID="cloud-backup-edit-s3"
            trailing={<Typography.Span tone="muted">{t('common.edit')}</Typography.Span>}
          />
        </Section>
      </>
    );
  }

  return (
    <>
      <ContentStack gap="group">
        <CardContainer>
          <ContentStack gap="group">
            <TextField disabled={busy} label={t('backup.cloud.s3.endpointLabel')}>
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

            <TextField disabled={busy} label={t('backup.cloud.s3.regionLabel')}>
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

            <TextField disabled={busy} label={t('backup.cloud.s3.bucketLabel')}>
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

            <TextField disabled={busy} label={t('backup.cloud.s3.accessKeyIdLabel')}>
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

            <TextField disabled={busy} label={t('backup.cloud.s3.secretAccessKeyLabel')}>
              <Input
                accessibilityLabel={t('backup.cloud.s3.secretAccessKeyLabel')}
                onChangeText={setSecretAccessKey}
                placeholder={
                  canReuseSavedSecret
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

            <TextField disabled={busy} label={t('backup.cloud.s3.rootLabel')}>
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
          </ContentStack>
        </CardContainer>
        <ActionRow>
          <Button
            disabled={busy}
            loading={saving}
            onPress={handleSave}
            testID="cloud-backup-save-s3"
          >
            {t('common.save')}
          </Button>

          <Button
            disabled={busy}
            loading={testing}
            onPress={handleTest}
            testID="cloud-backup-test-s3"
            variant="secondary"
          >
            {t('backup.cloud.testConnection')}
          </Button>
        </ActionRow>

        {isConfigured ? (
          <Button
            disabled={busy}
            onPress={handleCancel}
            testID="cloud-backup-cancel-s3"
            variant="ghost"
          >
            {t('common.cancel')}
          </Button>
        ) : null}
      </ContentStack>

      {isConfigured ? (
        <Section>
          <Section.Item
            destructive
            disabled={busy || clearing}
            label={t('backup.cloud.clearConfig')}
            onPress={confirmClear}
            showChevron={false}
            testID="cloud-backup-clear-s3"
          />
        </Section>
      ) : null}
    </>
  );
}
