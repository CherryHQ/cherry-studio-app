import { Button, useToast, Typography } from '@cherrystudio/ui/components';
import { type RefObject, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View, type ViewInstance } from 'react-native';

import { FileWorkspaceFolderSheet } from '@/frontend/components/FileFolderPicker';
import { useAgentSessionStatus } from '@/frontend/hooks/agent';
import { type FileWorkspaceAddress, useFileWorkspace } from '@/frontend/hooks/file';

/** Chat-owned workspace sheet: binds session/draft selection and task notices to the shared tree picker. */
export function FileWorkspaceSheet({
  address,
  onClose,
  onClosed,
  onOpenPreview,
  open,
  returnFocusRef,
}: {
  address: FileWorkspaceAddress;
  onClose: () => void;
  onClosed?: () => void;
  onOpenPreview: () => void;
  open: boolean;
  returnFocusRef?: RefObject<ViewInstance | null>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const workspace = useFileWorkspace(address);
  const selectWorkspace = workspace.select;

  const selectFolder = useCallback(
    async (id: string | null) => {
      try {
        await selectWorkspace(id);
        onClose();
      } catch {
        toast.show({ label: t('library.actionFailed'), variant: 'danger' });
      }
    },
    [selectWorkspace, onClose, t, toast],
  );
  const retryWorkspace = useCallback(() => {
    void workspace.refetch();
  }, [workspace]);

  const listError = address.sessionId ? workspace.error : workspace.folders.error;
  const isListLoading = address.sessionId ? workspace.isLoading : workspace.folders.isLoading;
  const defaultFolderError = !address.sessionId && workspace.defaultFolderError;
  const unavailable =
    workspace.isDefaultUnavailable ||
    Boolean(
      workspace.folderId &&
      ((workspace.workspace && workspace.workspace.deletedAt !== null) ||
        (workspace.folders.data &&
          !workspace.availableFolders.some((folder) => folder.id === workspace.folderId))),
    );

  const notice = address.sessionId ? (
    <WorkspaceTaskNotice sessionId={address.sessionId} />
  ) : defaultFolderError ? (
    <View className="flex-row items-center gap-2 px-5 pb-2">
      <Typography.Description fit="remaining">
        {t('workspace.defaultLoadFailed')}
      </Typography.Description>
      <Button onPress={() => void workspace.refetchDefaultFolder()} size="sm" variant="ghost">
        {t('common.retry')}
      </Button>
    </View>
  ) : null;

  return (
    <FileWorkspaceFolderSheet
      error={listError}
      folders={workspace.availableFolders}
      isLoading={isListLoading}
      isSaving={workspace.isSaving}
      isUnavailable={unavailable}
      notice={notice}
      onClose={onClose}
      onClosed={onClosed}
      onOpenPreview={onOpenPreview}
      onRetry={retryWorkspace}
      onSelect={selectFolder}
      open={open}
      returnFocusRef={returnFocusRef}
      selectedFolderId={workspace.folderId}
      testID="file-workspace-sheet"
      title={t('library.folders.title')}
    />
  );
}

function WorkspaceTaskNotice({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const { status } = useAgentSessionStatus(sessionId);
  return status &&
    ['running', 'awaiting-approval', 'awaiting-input', 'cancelling'].includes(status) ? (
    <Text className="px-5 pb-2 text-sm text-muted-foreground">{t('workspace.runningHint')}</Text>
  ) : null;
}
