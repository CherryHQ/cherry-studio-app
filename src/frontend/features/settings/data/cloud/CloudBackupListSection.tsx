import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import { Button, ContentState, Section, useAlert, useToast } from '@cherrystudio/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import { formatStorageSize, useBackupErrorReporter } from '@/frontend/appShell/backup';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  BackupError,
  type CloudBackupEntry,
  type CloudBackupProvider,
} from '@/shared/contracts/backup';

import { cloudBackupListKey, persistCloudBackupChange } from './cloudBackupQueryKeys';

interface CloudBackupListSectionProps {
  provider: CloudBackupProvider;
  revision: string | null;
  hasUnsavedChanges: boolean;
  disabled: boolean;
}

export function CloudBackupListSection({
  provider,
  revision,
  hasUnsavedChanges,
  disabled,
}: CloudBackupListSectionProps) {
  const { t, i18n } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const report = useBackupErrorReporter();
  const queryClient = useQueryClient();
  const { backup } = useBackupState();
  const { isRunning: deleting, run: runDelete } = useAsyncAction();
  const canQuery = revision !== null && !hasUnsavedChanges;
  const listKey = cloudBackupListKey(provider, revision);

  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => backup.listCloudBackups(provider, signal, revision ?? undefined),
    enabled: canQuery,
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const dateFormatter = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const deleteEntry = async (entry: CloudBackupEntry) => {
    if (revision === null) return;
    await runDelete(async ({ signal, isCurrent }) => {
      try {
        await persistCloudBackupChange(
          backup.deleteCloudBackup(provider, entry.name, signal, revision),
          queryClient,
          provider,
          revision,
        );
        if (!isCurrent()) return;
        toast.show({ label: t('backup.cloud.list.deleted'), variant: 'success' });
      } catch (error) {
        if (isCurrent()) report(error);
      }
    });
  };

  const confirmDelete = (entry: CloudBackupEntry) => {
    alert.confirm({
      title: t('backup.cloud.list.deleteTitle'),
      description: t('backup.cloud.list.deleteDescription', { name: entry.name }),
      confirmLabel: t('common.delete'),
      role: 'destructive',
      onConfirm: () => void deleteEntry(entry),
    });
  };

  const entries = listQuery.data ?? [];
  const isInitialLoading = canQuery && listQuery.isPending;
  const listError = canQuery && listQuery.isError ? listQuery.error : null;

  const listErrorDescription =
    listError instanceof BackupError && listError.code === 'cloud-auth'
      ? t('backup.cloud.error.auth')
      : listError instanceof BackupError && listError.code === 'cloud-not-found'
        ? t('backup.cloud.error.notFound')
        : listError instanceof BackupError && listError.code === 'cloud-network'
          ? t('backup.cloud.error.network')
          : t('backup.cloud.list.loadFailedDescription');

  const showCardPadding =
    !canQuery || isInitialLoading || Boolean(listError) || entries.length === 0;

  return (
    <Section
      contentClassName={showCardPadding ? 'p-4' : undefined}
      footer={t('backup.cloud.list.footer')}
    >
      <Section.Header title={t('backup.cloud.list.title')}>
        <Button
          accessibilityLabel={t('backup.cloud.list.refresh')}
          disabled={disabled || deleting || !canQuery || listQuery.isFetching}
          icon={<RefreshCwIcon />}
          onPress={() => void listQuery.refetch()}
          size="sm"
          testID={`cloud-backup-refresh-${provider}`}
          variant="ghost"
        />
      </Section.Header>
      {revision === null ? (
        <ContentState.Empty
          description={t('backup.cloud.list.saveToBrowse')}
          icon={
            <ContentState.Icon>
              <CloudIcon className="size-7 text-muted-foreground" />
            </ContentState.Icon>
          }
          title={t('backup.cloud.notConfigured')}
        />
      ) : hasUnsavedChanges ? (
        <ContentState.Empty
          description={t('backup.cloud.list.unsavedChanges')}
          icon={
            <ContentState.Icon>
              <CloudIcon className="size-7 text-muted-foreground" />
            </ContentState.Icon>
          }
          title={t('backup.cloud.list.title')}
        />
      ) : isInitialLoading ? (
        <ContentState.Loading title={t('backup.cloud.list.loading')} />
      ) : listError ? (
        <ContentState.Error
          description={listErrorDescription}
          primaryAction={{
            children: t('common.retry'),
            onPress: () => void listQuery.refetch(),
          }}
          title={t('backup.cloud.list.loadFailed')}
        />
      ) : entries.length === 0 ? (
        <ContentState.Empty
          description={t('backup.cloud.list.emptyDescription')}
          icon={
            <ContentState.Icon>
              <CloudIcon className="size-7 text-muted-foreground" />
            </ContentState.Icon>
          }
          title={t('backup.cloud.list.empty')}
        />
      ) : (
        entries.map((entry) => {
          const formattedTime = entry.modifiedAt
            ? dateFormatter.format(new Date(entry.modifiedAt))
            : null;
          const sizeLabel =
            entry.size !== null ? formatStorageSize(entry.size, t, i18n.language) : null;
          const description = formattedTime
            ? sizeLabel
              ? `${entry.name} · ${sizeLabel}`
              : entry.name
            : (sizeLabel ?? undefined);

          return (
            <Section.Item
              accessibilityActions={[{ name: 'delete', label: t('common.delete') }]}
              description={
                description ? (
                  <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                    {description}
                  </Text>
                ) : undefined
              }
              disabled={disabled || deleting}
              key={entry.name}
              label={
                <Text className="text-base text-foreground" numberOfLines={1}>
                  {formattedTime ?? entry.name}
                </Text>
              }
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === 'delete') confirmDelete(entry);
              }}
              onPress={() =>
                void backup
                  .prepareRestoreFromCloud(provider, entry.name, entry.size, revision)
                  .catch(report)
              }
              showChevron={false}
              testID={`cloud-backup-item-${provider}-${entry.name}`}
              trailing={
                <Button
                  accessibilityLabel={t('backup.cloud.list.deleteAccessibility', {
                    name: entry.name,
                  })}
                  disabled={disabled || deleting}
                  icon={<Trash2Icon />}
                  onPress={(event) => {
                    event.stopPropagation();
                    confirmDelete(entry);
                  }}
                  size="sm"
                  testID={`cloud-backup-delete-${provider}-${entry.name}`}
                  variant="ghost"
                />
              }
            />
          );
        })
      )}
    </Section>
  );
}
