import { Input, TextField, useToast, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useBackendModule } from '@/frontend/data/BackendProvider';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  DeepseekImportError,
  type DeepseekImportErrorCode,
  type DeepseekImportProgress,
} from '@/shared/contracts/deepseekImport';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';

const ERROR_KEYS = {
  invalid: 'settings.data.deepseek.error.invalid',
  unsupported: 'settings.data.deepseek.error.unsupported',
  empty: 'settings.data.deepseek.error.empty',
  'too-large': 'settings.data.deepseek.error.tooLarge',
  'disk-space': 'settings.data.deepseek.error.diskSpace',
  busy: 'settings.data.deepseek.error.busy',
  failed: 'settings.data.deepseek.error.failed',
  'invalid-link': 'settings.data.deepseek.error.invalidLink',
  'share-link': 'settings.data.deepseek.error.shareLink',
  'expired-link': 'settings.data.deepseek.error.expiredLink',
  download: 'settings.data.deepseek.error.download',
} as const satisfies Record<DeepseekImportErrorCode, string>;

export function DeepseekImportScreen() {
  const { t } = useTranslation();
  return (
    <SettingsScrollPage
      headerProps={{ title: t('settings.data.deepseek.title') }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <ImportAction />
    </SettingsScrollPage>
  );
}

function ImportAction() {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const importer = useBackendModule('deepseekImport');
  const { state: backupState } = useBackupState();
  const { isRunning: busy, run } = useAsyncAction();
  const [progress, setProgress] = useState<DeepseekImportProgress>();
  const [url, setUrl] = useState('');
  const [linkError, setLinkError] = useState<DeepseekImportErrorCode>();

  const importConversations = async () => {
    if (backupState.phase !== 'idle') return;
    await run(async ({ signal, isCurrent }) => {
      setLinkError(undefined);
      setProgress(undefined);
      let startedDownload = false;
      try {
        const result = await importer.importFromUrl(url, {
          signal,
          onProgress: (value) => {
            if (!isCurrent()) return;
            if (!startedDownload && value.phase === 'downloading') {
              startedDownload = true;
              Keyboard.dismiss();
            }
            setProgress(value);
          },
        });
        if (!isCurrent()) return;
        setUrl('');
        const partial = result.missingAttachments > 0 || result.skippedConversations > 0;
        toast.show({
          label: t(
            partial ? 'settings.data.deepseek.successPartial' : 'settings.data.deepseek.success',
            { sessions: result.sessions.toLocaleString(i18n.language) },
          ),
          variant: partial ? 'warning' : 'success',
        });
      } catch (error) {
        if (!isCurrent()) return;
        const code = error instanceof DeepseekImportError ? error.code : 'failed';
        if (code === 'invalid-link' || code === 'expired-link' || code === 'share-link') {
          setLinkError(code);
        } else {
          const messageKey =
            error instanceof DeepseekImportError &&
            code === 'download' &&
            error.reasonCode === 'rate-limited'
              ? 'settings.data.deepseek.error.rateLimited'
              : error instanceof DeepseekImportError &&
                  code === 'invalid' &&
                  error.reasonCode === 'schema-invalid'
                ? ERROR_KEYS.unsupported
                : ERROR_KEYS[code];
          toast.show({ label: t(messageKey), variant: 'danger' });
        }
      } finally {
        if (isCurrent()) setProgress(undefined);
      }
    });
  };
  let status: string | undefined;
  if (busy) {
    switch (progress?.phase) {
      case 'downloading':
        status = progress.total
          ? t('settings.data.deepseek.downloadingProgress', {
              percent: Math.min(
                100,
                Math.floor((progress.completed / progress.total) * 100),
              ).toLocaleString(i18n.language),
            })
          : t('settings.data.deepseek.downloading');
        break;
      case 'importing':
        status = t('settings.data.deepseek.progress', {
          completed: progress.completed.toLocaleString(i18n.language),
          total: progress.total.toLocaleString(i18n.language),
        });
        break;
      default:
        status = t('settings.data.deepseek.reading');
        break;
    }
  }
  return (
    <ContentStack gap="item">
      <TextField disabled={busy || backupState.phase !== 'idle'} invalid={Boolean(linkError)}>
        <TextField.Label>{t('settings.data.deepseek.linkLabel')}</TextField.Label>
        <Input
          accessibilityLabel={t('settings.data.deepseek.linkLabel')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="https://…"
          value={url}
          onChangeText={(value) => {
            setUrl(value);
            setLinkError(undefined);
          }}
          onSubmitEditing={() => void importConversations()}
          returnKeyType="go"
        />
        <TextField.Error>{linkError ? t(ERROR_KEYS[linkError]) : undefined}</TextField.Error>
      </TextField>
      {status ? (
        <Typography.Description accessibilityLiveRegion="polite">{status}</Typography.Description>
      ) : null}
    </ContentStack>
  );
}
