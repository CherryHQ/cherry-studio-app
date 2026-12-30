import { BottomSheet, Button, ContentState, FileTree } from '@cherrystudio/ui/components';
import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useIsFocused } from 'expo-router';
import { memo, type ReactNode, type RefObject, useCallback, useMemo, useState } from 'react';
import type { ViewInstance } from 'react-native';

import { useOpenFileEntry, FileEntryIcon } from '@/frontend/components/FileEntryPreview';
import { useFileEntryPages } from '@/frontend/hooks/file';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { useCreateFileFolder } from '../useCreateFileFolder';

/** One flattened line of the folder tree; expanded folders are followed by their contents. */
type WorkspaceRow =
  | { kind: 'none' }
  | { kind: 'folder'; folder: FileFolder; depth: number }
  | { kind: 'files'; folderId: string; depth: number; hasChildFolders: boolean };

type WorkspaceListExtraData = {
  previewFile?: (file: ResolvedFile) => void;
  expandedIds: ReadonlySet<string>;
  isActive: boolean;
  selectedId: string | null;
  isSaving: boolean;
  onSelect: (id: string | null) => void | Promise<void>;
  onToggle: (id: string) => void;
};

export type FileWorkspaceFolderSheetProps = {
  allowFilePreview?: boolean;
  error?: unknown;
  folders: readonly FileFolder[];
  isLoading?: boolean;
  isSaving?: boolean;
  isUnavailable?: boolean;
  notice?: ReactNode;
  onClose: () => void;
  onClosed?: () => void;
  onOpenPreview?: () => void;
  onRetry?: () => void;
  onSelect: (folderId: string | null) => void | Promise<void>;
  open: boolean;
  returnFocusRef?: RefObject<ViewInstance | null>;
  selectedFolderId: string | null;
  testID?: string;
  title?: string;
};

/** Directory selection, expansion and file preview have separate press targets. */
export function FileWorkspaceFolderSheet({
  allowFilePreview = true,
  error,
  folders,
  isLoading = false,
  isSaving = false,
  isUnavailable = false,
  notice,
  onClose,
  onClosed,
  onOpenPreview,
  onRetry,
  onSelect,
  open,
  returnFocusRef,
  selectedFolderId,
  testID = 'file-workspace-sheet',
  title,
}: FileWorkspaceFolderSheetProps) {
  const { t } = useI18n();
  const focused = useIsFocused();
  const isSheetOpen = open && focused;
  // The sheet body renders in a root portal. Capture navigation in the owning screen.
  const { openFileEntry } = useOpenFileEntry();
  const previewFile = useCommittedCallback((file: ResolvedFile) => {
    // Only an in-place preview would be covered by this sheet.
    if (openFileEntry(file) === 'pane') onOpenPreview?.();
  });
  const { requestCreate, isCreating } = useCreateFileFolder(null);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const rows = useMemo(() => {
    const childrenByParent = new Map<string | null, FileFolder[]>();
    for (const folder of folders) {
      const siblings = childrenByParent.get(folder.parentId) ?? [];
      siblings.push(folder);
      childrenByParent.set(folder.parentId, siblings);
    }
    const result: WorkspaceRow[] = [{ kind: 'none' }];
    const visit = (parentId: string | null, depth: number) => {
      for (const folder of childrenByParent.get(parentId) ?? []) {
        result.push({ kind: 'folder', folder, depth });
        if (!expandedIds.has(folder.id)) continue;
        visit(folder.id, depth + 1);
        result.push({
          kind: 'files',
          folderId: folder.id,
          depth: depth + 1,
          hasChildFolders: childrenByParent.has(folder.id),
        });
      }
    };
    visit(null, 0);
    return result;
  }, [expandedIds, folders]);
  const toggleFolder = useCallback((id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const listExtraData = useMemo<WorkspaceListExtraData>(
    () => ({
      previewFile: allowFilePreview ? previewFile : undefined,
      expandedIds,
      isActive: isSheetOpen,
      selectedId: selectedFolderId,
      isSaving,
      onSelect,
      onToggle: toggleFolder,
    }),
    [
      allowFilePreview,
      expandedIds,
      isSheetOpen,
      selectedFolderId,
      isSaving,
      previewFile,
      onSelect,
      toggleFolder,
    ],
  );

  return (
    <BottomSheet
      footer={
        <Button
          disabled={isCreating || isSaving}
          onPress={requestCreate}
          testID="file-workspace-create-folder"
        >
          {t('library.folders.create')}
        </Button>
      }
      onClosed={onClosed}
      onClose={onClose}
      // Keep the list mounted under the existing file viewer. Controlled hiding
      // on route blur preserves expansion, loaded pages and the scroll position.
      open={isSheetOpen}
      presentation="overlay"
      returnFocusRef={returnFocusRef}
      sizes={['large', 'full']}
      testID={testID}
      title={title ?? t('library.folders.title')}
    >
      {notice}
      {isUnavailable ? (
        <FileTree.Notice tone="warning">{t('workspace.unavailableHint')}</FileTree.Notice>
      ) : null}
      {(error || isLoading) && selectedFolderId !== null ? (
        <WorkspaceOptionRow
          depth={0}
          expanded={false}
          folder={null}
          isSaving={isSaving}
          onSelect={onSelect}
          onToggle={toggleFolder}
          selectedId={selectedFolderId}
        />
      ) : null}
      {error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={onRetry ? { children: t('common.retry'), onPress: onRetry } : undefined}
        />
      ) : isLoading ? (
        <ContentState.Loading title={t('library.loading')} />
      ) : (
        <FileTree.List
          mode="workspace"
          data={rows}
          extraData={listExtraData}
          getItemType={workspaceRowType}
          keyExtractor={workspaceRowKey}
          ListEmptyComponent={<ContentState.Empty title={t('library.folders.noChildren')} />}
          renderItem={renderWorkspaceRow}
          testID="file-workspace-options"
        />
      )}
    </BottomSheet>
  );
}

function renderWorkspaceRow({ item, extraData }: LegendListRenderItemProps<WorkspaceRow>) {
  const data = extraData as WorkspaceListExtraData;
  if (item.kind === 'files') {
    return (
      <WorkspaceFolderFiles
        key={item.folderId}
        depth={item.depth}
        enabled={data.isActive}
        folderId={item.folderId}
        hasChildFolders={item.hasChildFolders}
        previewFile={data.previewFile}
      />
    );
  }
  const folder = item.kind === 'folder' ? item : undefined;
  return (
    <WorkspaceOptionRow
      folder={folder?.folder ?? null}
      depth={folder?.depth ?? 0}
      expanded={Boolean(folder && data.expandedIds.has(folder.folder.id))}
      isSaving={data.isSaving}
      onSelect={data.onSelect}
      onToggle={data.onToggle}
      selectedId={data.selectedId}
    />
  );
}

const WorkspaceOptionRow = memo(function WorkspaceOptionRow({
  folder,
  depth,
  expanded,
  isSaving,
  onSelect,
  onToggle,
  selectedId,
}: {
  folder: FileFolder | null;
  depth: number;
  expanded: boolean;
  isSaving: boolean;
  onSelect: (id: string | null) => void | Promise<void>;
  onToggle: (id: string) => void;
  selectedId: string | null;
}) {
  const { t } = useI18n();
  const id = folder?.id ?? null;
  const name = folder?.name ?? t('workspace.none');
  const selected = selectedId === id;

  return (
    <FileTree.Location
      depth={depth}
      disabled={isSaving}
      selected={selected}
      select={{
        label: name,
        onPress: () => void onSelect(id),
        testID: id ? `file-workspace-option-${id}` : 'file-workspace-unlink',
      }}
      toggle={
        folder
          ? {
              expanded,
              label: t(expanded ? 'workspace.collapse' : 'workspace.expand', { name: folder.name }),
              onPress: () => onToggle(folder.id),
              testID: `file-workspace-expand-${folder.id}`,
            }
          : undefined
      }
    />
  );
});

function workspaceRowKey(row: WorkspaceRow) {
  return row.kind === 'none'
    ? 'none'
    : row.kind === 'folder'
      ? `folder:${row.folder.id}`
      : `files:${row.folderId}`;
}

function workspaceRowType(row: WorkspaceRow) {
  return row.kind;
}

function WorkspaceFolderFiles({
  depth,
  enabled,
  folderId,
  hasChildFolders,
  previewFile,
}: {
  depth: number;
  enabled: boolean;
  folderId: string;
  hasChildFolders: boolean;
  previewFile?: (file: ResolvedFile) => void;
}) {
  const { t } = useI18n();
  const query = useFileEntryPages({ folderId, enabled });

  return (
    <FileTree.Contents depth={depth} testID={`file-workspace-files-${folderId}`}>
      {query.entries.map((item) => {
        const name = item.libraryFile?.name ?? item.entry.filename;
        return (
          <FileTree.Preview
            key={item.entry.id}
            name={name}
            disabled={!item.uri}
            preview={<FileEntryIcon item={item} inline />}
            action={
              previewFile
                ? {
                    label: item.uri
                      ? t('workspace.preview', { name })
                      : `${name}, ${t('filePreview.unavailable')}`,
                    onPress: () => {
                      if (item.uri) previewFile({ entry: item.entry, uri: item.uri });
                    },
                    testID: `file-workspace-preview-${item.entry.id}`,
                  }
                : undefined
            }
          />
        );
      })}
      {query.error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void query.refresh() }}
        />
      ) : query.isLoading || query.isLoadingMore ? (
        <FileTree.Feedback placement="inline">
          <ContentState.Loading layout="row" title={t('library.loading')} />
        </FileTree.Feedback>
      ) : query.entries.length === 0 && !hasChildFolders ? (
        <FileTree.Empty>{t('library.empty')}</FileTree.Empty>
      ) : query.hasNext ? (
        <Button onPress={() => void query.loadNext()} size="sm" variant="ghost">
          {t('workspace.loadMore')}
        </Button>
      ) : null}
    </FileTree.Contents>
  );
}
