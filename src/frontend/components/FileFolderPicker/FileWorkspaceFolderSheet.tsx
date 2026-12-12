import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleSlashIcon from '@cherrystudio/app-icons/icons/circle-slash';
import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import { BottomSheet, Button, ContentState } from '@cherrystudio/ui/components';
import { layoutSpacing } from '@cherrystudio/ui/layout';
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useIsFocused } from 'expo-router';
import { memo, type ReactNode, type RefObject, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import {
  FileEntrySkeleton,
  LoadedFileEntryPreview,
  useOpenFileEntry,
} from '@/frontend/components/FileEntryPreview';
import { useFileEntryPages } from '@/frontend/hooks/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { useCreateFileFolder } from './useCreateFileFolder';

/** One flattened line of the folder tree; expanded folders are followed by their contents. */
type WorkspaceRow =
  | { kind: 'none' }
  | { kind: 'folder'; folder: FileFolder; depth: number }
  | { kind: 'files'; folderId: string; depth: number; hasChildFolders: boolean };

type WorkspaceListExtraData = {
  allowFilePreview: boolean;
  expandedIds: ReadonlySet<string>;
  isActive: boolean;
  selectedId: string | null;
  isSaving: boolean;
  onOpenPreview?: () => void;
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

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingBottom: layoutSpacing.listBottomPadding },
});
// Each level starts where its parent's name starts: page edge, icon and gap.
const LEVEL_INDENT = 36;
const MAX_INDENT_DEPTH = 4;

function folderIndent(depth: number) {
  return layoutSpacing.sheetGutter + Math.min(depth, MAX_INDENT_DEPTH) * LEVEL_INDENT;
}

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
  const { t } = useTranslation();
  const focused = useIsFocused();
  const isSheetOpen = open && focused;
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
      allowFilePreview,
      expandedIds,
      isActive: isSheetOpen,
      selectedId: selectedFolderId,
      isSaving,
      onOpenPreview,
      onSelect,
      onToggle: toggleFolder,
    }),
    [
      allowFilePreview,
      expandedIds,
      isSheetOpen,
      selectedFolderId,
      isSaving,
      onOpenPreview,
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
        <Text className="px-5 pb-2 text-sm text-warning">{t('workspace.unavailableHint')}</Text>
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
        <LegendList
          contentContainerStyle={styles.content}
          data={rows}
          estimatedItemSize={56}
          extraData={listExtraData}
          getItemType={workspaceRowType}
          keyExtractor={workspaceRowKey}
          ListEmptyComponent={<ContentState.Empty title={t('library.folders.noChildren')} />}
          maintainVisibleContentPosition={false}
          nestedScrollEnabled
          recycleItems
          renderItem={renderWorkspaceRow}
          style={styles.list}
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
        allowFilePreview={data.allowFilePreview}
        depth={item.depth}
        enabled={data.isActive}
        folderId={item.folderId}
        hasChildFolders={item.hasChildFolders}
        onOpenPreview={data.onOpenPreview}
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
  const { t } = useTranslation();
  const id = folder?.id ?? null;
  const name = folder?.name ?? t('workspace.none');
  const selected = selectedId === id;

  // The name selects the workspace; the chevron only reveals its contents.
  return (
    <View>
      <View className="flex-row items-center pr-2" style={{ paddingLeft: folderIndent(depth) }}>
        <Pressable
          accessibilityLabel={name}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected, disabled: isSaving }}
          className="min-h-14 min-w-0 flex-1 flex-row items-center gap-3 py-2 active:opacity-60 disabled:opacity-40"
          disabled={isSaving}
          onPress={() => void onSelect(id)}
          testID={id ? `file-workspace-option-${id}` : 'file-workspace-unlink'}
        >
          {folder ? (
            <FolderIcon className="size-6 text-muted-foreground" />
          ) : (
            <CircleSlashIcon className="size-6 text-muted-foreground" />
          )}
          <Text
            className="min-w-0 flex-1 text-base text-foreground"
            ellipsizeMode="middle"
            numberOfLines={1}
          >
            {name}
          </Text>
          {selected && folder ? <CheckIcon className="size-5 text-foreground" /> : null}
        </Pressable>
        {folder ? (
          <Pressable
            accessibilityLabel={t(expanded ? 'workspace.collapse' : 'workspace.expand', {
              name: folder.name,
            })}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            className="size-11 items-center justify-center rounded-lg active:bg-secondary"
            onPress={() => onToggle(folder.id)}
            testID={`file-workspace-expand-${folder.id}`}
          >
            {expanded ? (
              <ChevronDownIcon className="size-4 text-muted-foreground" />
            ) : (
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            )}
          </Pressable>
        ) : (
          // Without an expand control, the check takes that column to line up with the chevrons.
          <View className="w-11 items-center">
            {selected ? <CheckIcon className="size-5 text-foreground" /> : null}
          </View>
        )}
      </View>
    </View>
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
  allowFilePreview,
  depth,
  enabled,
  folderId,
  hasChildFolders,
  onOpenPreview,
}: {
  allowFilePreview: boolean;
  depth: number;
  enabled: boolean;
  folderId: string;
  hasChildFolders: boolean;
  onOpenPreview?: () => void;
}) {
  const { t } = useTranslation();
  const { openFileEntry } = useOpenFileEntry();
  const query = useFileEntryPages({ folderId, enabled });

  return (
    <View
      className="pr-5"
      style={{ paddingLeft: folderIndent(depth) }}
      testID={`file-workspace-files-${folderId}`}
    >
      {query.entries.map((item) => {
        const name = item.libraryFile?.name ?? item.entry.filename;
        const previewContent = (
          <>
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
            >
              {item.isPreviewLoading ? (
                <FileEntrySkeleton size={24} variant="icon" />
              ) : (
                <LoadedFileEntryPreview
                  entry={item.entry}
                  previewUri={item.previewUri}
                  size={24}
                  uri={item.uri}
                  variant="icon"
                />
              )}
            </View>
            <Text
              className="min-w-0 flex-1 text-base text-foreground"
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {name}
            </Text>
          </>
        );
        return allowFilePreview ? (
          <Pressable
            accessibilityLabel={
              item.uri
                ? t('workspace.preview', { name })
                : `${name}, ${t('filePreview.unavailable')}`
            }
            accessibilityRole="button"
            className="min-h-14 flex-row items-center gap-3 py-2 active:opacity-60 disabled:opacity-40"
            disabled={!item.uri}
            key={item.entry.id}
            onPress={() => {
              // A file beside chat would sit under this sheet, so the sheet gives way to it.
              if (item.uri && openFileEntry({ entry: item.entry, uri: item.uri }) === 'pane') {
                onOpenPreview?.();
              }
            }}
            testID={`file-workspace-preview-${item.entry.id}`}
          >
            {previewContent}
          </Pressable>
        ) : (
          <View className="min-h-14 flex-row items-center gap-3 py-2" key={item.entry.id}>
            {previewContent}
          </View>
        );
      })}
      {query.error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void query.refresh() }}
        />
      ) : query.isLoading || query.isLoadingMore ? (
        <View className="py-2">
          <ContentState.Loading layout="row" title={t('library.loading')} />
        </View>
      ) : query.entries.length === 0 && !hasChildFolders ? (
        <Text className="py-3 text-sm text-muted-foreground">{t('library.empty')}</Text>
      ) : query.hasNext ? (
        <Button onPress={() => void query.loadNext()} size="sm" variant="ghost">
          {t('workspace.loadMore')}
        </Button>
      ) : null}
    </View>
  );
}
