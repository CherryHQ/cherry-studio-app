import { Typography, ValueRow, ProgressBar } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Button, Dialog, useToast } from '@cherrystudio/ui/shell';
import * as Sharing from 'expo-sharing';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import type { BackupExport, BackupPreview, BackupState } from '@/shared/contracts/backup';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import { canSaveBackupToDownloads, saveBackupExport } from './saveBackupExport';
import { useBackupErrorReporter } from './useBackupErrorReporter';
import { useRecordBackupCompletion } from './useBackupReminder';

const RUNNING_PHASE_TITLES: Partial<Record<BackupState['phase'], string>> = {
  capturing: 'backup.progress.export',
  packing: 'backup.progress.export',
  uploading: 'backup.progress.upload',
  downloading: 'backup.progress.download',
  validating: 'backup.progress.import',
  staging: 'backup.progress.restore',
};

const PLATFORM_NAMES: Record<string, string> = { android: 'Android', ios: 'iOS' };

type ExportAction = 'save' | 'share';

/**
 * The single surface for a backup or restore: progress, then the finished export or the restore
 * preview. Mounted beside the root stack, so while work runs the user cannot act on any route
 * until it finishes or is cancelled.
 *
 * Dialog content renders through a portal outside the app's providers, so every hook runs here
 * and the content components only receive props.
 */
export function BackupDialog() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const recordCompletion = useRecordBackupCompletion();
  const report = useBackupErrorReporter();
  const { backup, state } = useBackupState();
  const permissions = useBackendModule('permissions');
  const [pendingAction, setPendingAction] = useState<ExportAction>();
  const runningTitle = RUNNING_PHASE_TITLES[state.phase];
  const exported = state.phase === 'exported' ? state.exported : undefined;
  const preview = state.phase === 'ready' ? state.preview : undefined;
  const title = runningTitle
    ? t(runningTitle)
    : exported
      ? t('backup.save')
      : preview
        ? t('backup.confirm.title')
        : '';

  const canSaveToDownloads = canSaveBackupToDownloads();
  const usesSystemSheet =
    pendingAction === 'share' || (pendingAction === 'save' && !canSaveToDownloads);

  const runExportAction = async (
    action: ExportAction,
    target: Pick<BackupExport, 'uri' | 'filename'>,
  ) => {
    setPendingAction(action);
    try {
      if (action === 'save') {
        const destination = await saveBackupExport(target, permissions);
        toast.show({
          label: t(destination === 'downloads' ? 'backup.savedToDownloads' : 'backup.saved'),
          variant: 'success',
        });
        // The saved copy is the result; the temporary export is no longer needed.
        backup.cancel();
      } else {
        if (!(await Sharing.isAvailableAsync())) throw new Error('sharing unavailable');
        await Sharing.shareAsync(target.uri, {
          dialogTitle: t('backup.save'),
          mimeType: 'application/zip',
          UTI: 'public.zip-archive',
        });
      }
      recordCompletion();
    } catch (error) {
      // Both platforms reject a dismissed folder picker with a "cancelled" error.
      if (!/cancel/i.test(String(error))) {
        toast.show({
          label: t(action === 'save' ? 'backup.error.save' : 'backup.error.share'),
          variant: 'danger',
        });
      }
    } finally {
      setPendingAction(undefined);
    }
  };

  return (
    <Dialog
      // Running work only closes by finishing or cancelling; a result closes like Cancel.
      onOpenChange={(open) => {
        if (!open && !runningTitle && !pendingAction) backup.cancel();
      }}
      // The dialog draws above presented system sheets, so it steps aside while the folder picker
      // or share sheet is open and returns when that sheet closes.
      open={title !== '' && !usesSystemSheet}
      testID="backup-dialog"
      title={title}
    >
      {runningTitle ? (
        <BackupProgress
          completed={state.completed}
          label={title}
          onCancel={backup.cancel}
          total={state.total}
        />
      ) : exported ? (
        <BackupExportResult
          exported={exported}
          onDiscard={backup.cancel}
          onSave={() => void runExportAction('save', exported)}
          onShare={() => void runExportAction('share', exported)}
          pendingAction={pendingAction}
          saveLabel={t(canSaveToDownloads ? 'backup.saveToDownloads' : 'backup.saveToFiles')}
        />
      ) : preview ? (
        <BackupRestorePreview
          onCancel={backup.cancel}
          onRestore={() => void backup.applyRestore(preview.id).catch(report)}
          preview={preview}
        />
      ) : null}
    </Dialog>
  );
}

function BackupProgress({
  completed,
  label,
  onCancel,
  total,
}: {
  completed: number;
  label: string;
  onCancel: () => void;
  total: number;
}) {
  const { t } = useTranslation();
  const percent = total > 0 ? Math.floor((completed / total) * 100) : null;

  return (
    <>
      <ProgressBar label={label} percent={percent} />
      <Button onPress={onCancel} variant="secondary">
        {t('common.cancel')}
      </Button>
    </>
  );
}

function BackupSummary({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <ValueRow.Summary>
      {rows.map(([label, value]) => (
        <ValueRow key={label} label={label} value={value} variant="compact" />
      ))}
    </ValueRow.Summary>
  );
}

const MEBIBYTE = 1024 * 1024;

/** What a backup carries; an enterprise backup leaves the organization's own content out. */
export function backupContentNoticeKey() {
  return isEnterpriseProfile() ? 'backup.sensitiveEnterprise' : 'backup.sensitive';
}

export function formatStorageSize(bytes: number, t: TFunction, language: string): string {
  const inMegabytes = bytes >= MEBIBYTE;
  const size = (inMegabytes ? bytes / MEBIBYTE : bytes / 1024).toLocaleString(language, {
    maximumFractionDigits: 1,
  });
  return t(inMegabytes ? 'backup.details.sizeValue' : 'backup.details.sizeValueKb', { size });
}

function useCountRows(counts: {
  sessions: number;
  messages: number;
  files: number;
  bytes: number;
}) {
  const { t, i18n } = useTranslation();
  const format = (value: number) => value.toLocaleString(i18n.language);
  return [
    [t('backup.details.sessions'), format(counts.sessions)],
    [t('backup.details.messages'), format(counts.messages)],
    [t('backup.details.files'), format(counts.files)],
    [t('backup.details.size'), formatStorageSize(counts.bytes, t, i18n.language)],
  ] as const;
}

function BackupExportResult({
  exported,
  onDiscard,
  onSave,
  onShare,
  pendingAction,
  saveLabel,
}: {
  exported: BackupExport;
  onDiscard: () => void;
  onSave: () => void;
  onShare: () => void;
  pendingAction: ExportAction | undefined;
  saveLabel: string;
}) {
  const { t } = useTranslation();
  const rows = useCountRows(exported);
  const isPending = pendingAction !== undefined;

  return (
    <>
      <BackupSummary rows={rows} />
      <Typography.Description>{t(backupContentNoticeKey())}</Typography.Description>
      <ContentStack gap="compact">
        <Button disabled={isPending} loading={pendingAction === 'save'} onPress={onSave}>
          {saveLabel}
        </Button>
        <Button
          disabled={isPending}
          loading={pendingAction === 'share'}
          onPress={onShare}
          variant="secondary"
        >
          {t('backup.share')}
        </Button>
        <Button disabled={isPending} onPress={onDiscard} variant="ghost">
          {t('common.cancel')}
        </Button>
      </ContentStack>
    </>
  );
}

function BackupRestorePreview({
  onCancel,
  onRestore,
  preview,
}: {
  onCancel: () => void;
  onRestore: () => void;
  preview: BackupPreview;
}) {
  const { t, i18n } = useTranslation();
  const countRows = useCountRows(preview);
  const rows = [
    [t('backup.details.createdAt'), new Date(preview.createdAt).toLocaleString(i18n.language)],
    [
      t('backup.details.source'),
      t('backup.details.sourceValue', {
        platform: PLATFORM_NAMES[preview.platform] ?? preview.platform,
        version: preview.appVersion,
      }),
    ],
    ...countRows,
  ] as const;

  return (
    <>
      <BackupSummary rows={rows} />
      <Typography.Description>{t('backup.confirm.description')}</Typography.Description>
      {/* The restored profile opens only after its first sync, so a restore needs the network. */}
      {isEnterpriseProfile() ? (
        <Typography.Description>{t('backup.confirm.enterpriseSync')}</Typography.Description>
      ) : null}
      <ContentStack gap="compact">
        <Button onPress={onRestore} variant="destructive">
          {t('backup.apply')}
        </Button>
        <Button onPress={onCancel} variant="secondary">
          {t('common.cancel')}
        </Button>
      </ContentStack>
    </>
  );
}
