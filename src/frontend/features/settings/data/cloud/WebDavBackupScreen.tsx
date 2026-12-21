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
import { ContentStack, Inline, CardContainer, ActionRow } from '@cherrystudio/ui/layout';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useBackupErrorReporter, useRecordBackupCompletion } from '@/frontend/appShell/backup';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  DEFAULT_WEBDAV_BACKUP_PATH,
  normalizeCloudBackupServerUrl,
  type WebDavBackupConfigSummary,
} from '@/shared/contracts/backup';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';
import { CloudBackupListSection } from './CloudBackupListSection';
import { CLOUD_BACKUP_SETTINGS_KEY, persistCloudBackupChange } from './cloudBackupQueryKeys';

const NUTSTORE_WEBDAV_URL = 'https://dav.jianguoyun.com/dav';

function formatHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host || rawUrl;
  } catch {
    return rawUrl;
  }
}

function formRevisionKey(summary: WebDavBackupConfigSummary | null): string {
  if (!summary) return 'empty';
  return `${summary.url}|${summary.username}|${summary.path}|${summary.hasPassword ? '1' : '0'}`;
}

export function WebDavBackupScreen() {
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
      headerProps={{ title: t('backup.cloud.webdav.title') }}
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
        <WebDavBackupForm
          key={formRevisionKey(settingsQuery.data.webdav)}
          summary={settingsQuery.data.webdav}
        />
      )}
    </SettingsScrollPage>
  );
}

function WebDavBackupForm({ summary }: { summary: WebDavBackupConfigSummary | null }) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const recordCompletion = useRecordBackupCompletion();
  const report = useBackupErrorReporter();
  const queryClient = useQueryClient();
  const { backup, state } = useBackupState();

  const [url, setUrl] = useState(summary?.url ?? '');
  const [username, setUsername] = useState(summary?.username ?? '');
  const [password, setPassword] = useState('');
  const [path, setPath] = useState(summary?.path ?? DEFAULT_WEBDAV_BACKUP_PATH);
  const [isEditing, setIsEditing] = useState(false);

  const { isRunning: saving, run: runSave } = useAsyncAction();
  const { isRunning: testing, run: runTest } = useAsyncAction();
  const { isRunning: clearing, run: runClear } = useAsyncAction();
  const { isRunning: uploading, run: runUpload } = useAsyncAction();

  const isConfigured = summary !== null;
  const canReuseSavedPassword =
    summary?.hasPassword &&
    normalizeCloudBackupServerUrl(url) === summary.url &&
    username.trim() === summary.username;
  const normalizedDraftPath = path.trim() || DEFAULT_WEBDAV_BACKUP_PATH;
  const busy = state.phase !== 'idle' || saving || testing || clearing || uploading;

  const applyNutstorePreset = () => {
    setUrl(NUTSTORE_WEBDAV_URL);
    if (!path.trim()) setPath(DEFAULT_WEBDAV_BACKUP_PATH);
  };

  const handleCancel = () => {
    Keyboard.dismiss();
    setUrl(summary?.url ?? '');
    setUsername(summary?.username ?? '');
    setPath(summary?.path ?? DEFAULT_WEBDAV_BACKUP_PATH);
    setPassword('');
    setIsEditing(false);
  };

  const handleSave = () => {
    Keyboard.dismiss();
    void runSave(async ({ isCurrent }) => {
      try {
        const saved = await persistCloudBackupChange(
          backup.saveWebDavConfig({
            url,
            username,
            password: password.length > 0 ? password : undefined,
            path: normalizedDraftPath,
          }),
          queryClient,
          'webdav',
        );
        if (!isCurrent()) return;
        setUrl(saved.url);
        setUsername(saved.username);
        setPath(saved.path);
        setPassword('');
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
        await backup.testWebDavConnection(
          {
            url,
            username,
            password: password.length > 0 ? password : undefined,
            path: normalizedDraftPath,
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
            await persistCloudBackupChange(backup.clearWebDavConfig(), queryClient, 'webdav');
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
        await persistCloudBackupChange(backup.uploadBackupToCloud('webdav'), queryClient, 'webdav');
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
          testID="cloud-backup-upload-webdav"
        >
          {t('backup.cloud.uploadNow')}
        </Button>

        <CloudBackupListSection disabled={busy} provider="webdav" revision={summary.revision} />

        <Section title={t('backup.cloud.connectionTitle')}>
          <Section.Item
            description={`${summary.username} · ${summary.path}`}
            disabled={busy}
            label={formatHost(summary.url)}
            onPress={() => setIsEditing(true)}
            showChevron
            testID="cloud-backup-edit-webdav"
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
            <TextField disabled={busy}>
              <Inline gap="compact" justify="between">
                <TextField.Label>{t('backup.cloud.webdav.urlLabel')}</TextField.Label>
                <Button
                  disabled={busy}
                  onPress={applyNutstorePreset}
                  size="inline"
                  testID="webdav-preset-nutstore"
                  variant="link"
                >
                  {t('backup.cloud.webdav.nutstorePreset')}
                </Button>
              </Inline>
              <Input
                accessibilityLabel={t('backup.cloud.webdav.urlLabel')}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={setUrl}
                placeholder="https://dav.jianguoyun.com/dav"
                testID="webdav-input-url"
                value={url}
              />
            </TextField>

            <TextField disabled={busy} label={t('backup.cloud.webdav.usernameLabel')}>
              <Input
                accessibilityLabel={t('backup.cloud.webdav.usernameLabel')}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setUsername}
                placeholder={t('backup.cloud.webdav.usernamePlaceholder')}
                testID="webdav-input-username"
                value={username}
              />
            </TextField>

            <TextField disabled={busy} label={t('backup.cloud.webdav.passwordLabel')}>
              <Input
                accessibilityLabel={t('backup.cloud.webdav.passwordLabel')}
                onChangeText={setPassword}
                placeholder={
                  canReuseSavedPassword
                    ? t('backup.cloud.secretSavedPlaceholder')
                    : t('backup.cloud.webdav.passwordPlaceholder')
                }
                testID="webdav-input-password"
                type="password"
                value={password}
                visibilityAccessibilityLabels={{
                  hide: t('backup.cloud.hideSecret'),
                  show: t('backup.cloud.showSecret'),
                }}
              />
            </TextField>

            <TextField disabled={busy} label={t('backup.cloud.webdav.pathLabel')}>
              <Input
                accessibilityLabel={t('backup.cloud.webdav.pathLabel')}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setPath}
                placeholder={DEFAULT_WEBDAV_BACKUP_PATH}
                testID="webdav-input-path"
                value={path}
              />
            </TextField>
          </ContentStack>
        </CardContainer>
        <ActionRow>
          <Button
            disabled={busy}
            loading={saving}
            onPress={handleSave}
            testID="cloud-backup-save-webdav"
          >
            {t('common.save')}
          </Button>

          <Button
            disabled={busy}
            loading={testing}
            onPress={handleTest}
            testID="cloud-backup-test-webdav"
            variant="secondary"
          >
            {t('backup.cloud.testConnection')}
          </Button>
        </ActionRow>

        {isConfigured ? (
          <Button
            disabled={busy}
            onPress={handleCancel}
            testID="cloud-backup-cancel-webdav"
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
            testID="cloud-backup-clear-webdav"
          />
        </Section>
      ) : null}
    </>
  );
}
