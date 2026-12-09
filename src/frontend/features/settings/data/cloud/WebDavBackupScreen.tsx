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
import { Keyboard, Text, View } from 'react-native';

import { useBackupErrorReporter } from '@/frontend/appShell/backup';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  DEFAULT_WEBDAV_BACKUP_PATH,
  type WebDavBackupConfigSummary,
} from '@/shared/contracts/backup';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';
import { CloudBackupListSection } from './CloudBackupListSection';
import { CLOUD_BACKUP_SETTINGS_KEY, cloudBackupListKey } from './cloudBackupQueryKeys';

const NUTSTORE_WEBDAV_URL = 'https://dav.jianguoyun.com/dav';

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
      contentClassName="gap-6"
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
  const { t, i18n } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const report = useBackupErrorReporter();
  const queryClient = useQueryClient();
  const { backup, state } = useBackupState();

  const [url, setUrl] = useState(summary?.url ?? '');
  const [username, setUsername] = useState(summary?.username ?? '');
  const [password, setPassword] = useState('');
  const [path, setPath] = useState(summary?.path ?? DEFAULT_WEBDAV_BACKUP_PATH);

  const { isRunning: saving, run: runSave } = useAsyncAction();
  const { isRunning: testing, run: runTest } = useAsyncAction();
  const { isRunning: clearing, run: runClear } = useAsyncAction();
  const { isRunning: uploading, run: runUpload } = useAsyncAction();

  const isConfigured = summary !== null;
  const hasSavedPassword = summary?.hasPassword ?? false;
  const normalizedDraftPath = path.trim() || DEFAULT_WEBDAV_BACKUP_PATH;
  const hasUnsavedChanges = summary
    ? url.trim() !== summary.url ||
      username.trim() !== summary.username ||
      normalizedDraftPath !== summary.path ||
      password.length > 0
    : false;
  const busy = state.phase !== 'idle' || saving || testing || clearing || uploading;

  const dateFormatter = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const applyNutstorePreset = () => {
    setUrl(NUTSTORE_WEBDAV_URL);
    if (!path.trim()) setPath(DEFAULT_WEBDAV_BACKUP_PATH);
  };

  const handleSave = () => {
    Keyboard.dismiss();
    void runSave(async ({ isCurrent }) => {
      try {
        const saved = await backup.saveWebDavConfig({
          url,
          username,
          password: password.length > 0 ? password : undefined,
          path: normalizedDraftPath,
        });
        if (!isCurrent()) return;
        setUrl(saved.url);
        setUsername(saved.username);
        setPath(saved.path);
        setPassword('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
          queryClient.invalidateQueries({ queryKey: cloudBackupListKey('webdav') }),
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
            await backup.clearWebDavConfig();
            if (!isCurrent()) return;
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
              queryClient.invalidateQueries({ queryKey: cloudBackupListKey('webdav') }),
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
        await backup.uploadBackupToCloud('webdav');
        if (!isCurrent()) return;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
          queryClient.invalidateQueries({ queryKey: cloudBackupListKey('webdav') }),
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
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-sm font-medium text-muted-foreground">
            {t('backup.cloud.webdav.presetTitle')}
          </Text>
          <Button
            disabled={busy}
            onPress={applyNutstorePreset}
            size="sm"
            testID="webdav-preset-nutstore"
            variant="outline"
          >
            {t('backup.cloud.webdav.nutstorePreset')}
          </Button>
        </View>
        <Text className="text-xs text-muted-foreground">
          {t('backup.cloud.webdav.nutstoreHint')}
        </Text>

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.webdav.urlLabel')}</TextField.Label>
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

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.webdav.usernameLabel')}</TextField.Label>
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

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.webdav.passwordLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('backup.cloud.webdav.passwordLabel')}
            onChangeText={setPassword}
            placeholder={
              hasSavedPassword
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

        <TextField disabled={busy}>
          <TextField.Label>{t('backup.cloud.webdav.pathLabel')}</TextField.Label>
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

        <View className="flex-row gap-3">
          <View className="flex-1">
            <Button
              disabled={busy}
              loading={saving}
              onPress={handleSave}
              testID="cloud-backup-save-webdav"
            >
              {t('common.save')}
            </Button>
          </View>
          <View className="flex-1">
            <Button
              disabled={busy}
              loading={testing}
              onPress={handleTest}
              testID="cloud-backup-test-webdav"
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
            testID="cloud-backup-clear-webdav"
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
            testID="cloud-backup-upload-webdav"
          />
        </Section>
      ) : null}

      <CloudBackupListSection
        disabled={busy}
        hasUnsavedChanges={hasUnsavedChanges}
        isConfigured={isConfigured}
        provider="webdav"
      />
    </>
  );
}
