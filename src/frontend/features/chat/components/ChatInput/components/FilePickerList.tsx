import { Button, ContentState, FileTree } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { FileEntryIcon } from '@/frontend/components/FileEntryPreview';
import { useQuery } from '@/frontend/data';
import { type ResolvedFileEntry, useFileEntryPages } from '@/frontend/hooks/file';
import type { FileEntryId } from '@/shared/data/types/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

const EMPTY_FOLDERS: readonly FileFolder[] = [];
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(language: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(language);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    dateFormatters.set(language, formatter);
  }
  return formatter;
}

type FilePickerDirectoryItem =
  | { kind: 'folder'; folder: FileFolder }
  | { kind: 'file'; file: ResolvedFileEntry };

type FilePickerSelection = {
  attachedIds: ReadonlySet<FileEntryId>;
  isSelectionLimitReached?: boolean;
  selectedIds: ReadonlySet<FileEntryId>;
  onToggle: (file: ResolvedFileEntry) => void;
};

type FilePickerListData = FilePickerSelection & {
  dateFormatter: Intl.DateTimeFormat;
  expandedIds: ReadonlySet<string>;
  folders: readonly FileFolder[];
  onToggleFolder: (id: string) => void;
};

/** Keep expansion above recycled rows; each open directory reuses the shared file pages. */
export function FilePickerList({
  attachedIds,
  isSelectionLimitReached,
  selectedIds,
  onToggle,
}: FilePickerSelection) {
  const { t, i18n } = useTranslation();
  const folders = useQuery('/files/folders');
  const folderData = folders.data ?? EMPTY_FOLDERS;
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const directory = useFilePickerDirectory(null, folderData);
  const error = folders.error ?? directory.error;
  const isLoading = folders.isLoading || directory.isLoading;
  const dateFormatter = getDateFormatter(i18n.resolvedLanguage ?? i18n.language);

  const toggleFolder = useCallback((id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  async function refresh() {
    await Promise.all([folders.refetch(), directory.refresh()]);
  }

  const listData = useMemo<FilePickerListData>(
    () => ({
      attachedIds,
      isSelectionLimitReached,
      selectedIds,
      onToggle,
      dateFormatter,
      expandedIds,
      folders: folderData,
      onToggleFolder: toggleFolder,
    }),
    [
      attachedIds,
      isSelectionLimitReached,
      selectedIds,
      onToggle,
      dateFormatter,
      expandedIds,
      folderData,
      toggleFolder,
    ],
  );

  if (directory.items.length === 0) {
    return (
      <FileTree.Feedback placement="attachments">
        {error ? (
          <FilePickerError onRetry={refresh} />
        ) : isLoading ? (
          <ContentState.Loading title={t('chat.filePicker.loading')} />
        ) : (
          <ContentState.Empty title={t('library.empty')} />
        )}
      </FileTree.Feedback>
    );
  }

  return (
    <FileTree.List
      mode="attachments"
      data={directory.items}
      extraData={listData}
      getItemType={filePickerItemType}
      keyExtractor={filePickerItemKey}
      ListFooterComponent={
        error ? (
          <FileTree.Feedback placement="footer">
            <FilePickerError onRetry={refresh} />
          </FileTree.Feedback>
        ) : isLoading || directory.isLoadingMore ? (
          <FileTree.Feedback placement="footer">
            <ContentState.Loading title={t('chat.filePicker.loading')} />
          </FileTree.Feedback>
        ) : null
      }
      onEndReached={() => {
        if (!error) void directory.loadNext();
      }}
      renderItem={renderFilePickerItem}
      testID="file-picker-list"
    />
  );
}

/** Like the library, a level lists its folders first, then its files newest first. */
function useFilePickerDirectory(folderId: string | null, folders: readonly FileFolder[]) {
  const query = useFileEntryPages({ enabled: true, folderId });
  const { entries } = query;
  const items = useMemo<FilePickerDirectoryItem[]>(
    () => [
      ...folders
        .filter((folder) => folder.parentId === folderId)
        .map((folder) => ({ kind: 'folder' as const, folder })),
      ...entries.map((file) => ({ kind: 'file' as const, file })),
    ],
    [entries, folderId, folders],
  );
  return { ...query, items };
}

function filePickerItemKey(item: FilePickerDirectoryItem) {
  return item.kind === 'folder' ? `folder:${item.folder.id}` : `file:${item.file.entry.id}`;
}

function filePickerItemType(item: FilePickerDirectoryItem) {
  return item.kind;
}

function renderFilePickerItem({
  extraData,
  item,
}: LegendListRenderItemProps<FilePickerDirectoryItem>) {
  return <FilePickerItem data={extraData as FilePickerListData} depth={0} item={item} />;
}

function FilePickerItem({
  data,
  depth,
  item,
}: {
  data: FilePickerListData;
  depth: number;
  item: FilePickerDirectoryItem;
}) {
  const { t } = useTranslation();
  if (item.kind === 'file') {
    return (
      <FilePickerFileRow
        depth={depth}
        isAttached={data.attachedIds.has(item.file.entry.id)}
        isSelected={data.selectedIds.has(item.file.entry.id)}
        isSelectionLimitReached={Boolean(data.isSelectionLimitReached)}
        item={item.file}
        modifiedDate={data.dateFormatter.format(item.file.entry.updatedAt)}
        onToggle={data.onToggle}
      />
    );
  }

  const { folder } = item;
  const expanded = data.expandedIds.has(folder.id);
  return (
    <FileTree.Folder
      depth={depth}
      name={folder.name}
      toggle={{
        expanded,
        label: t(expanded ? 'workspace.collapse' : 'workspace.expand', { name: folder.name }),
        onPress: () => data.onToggleFolder(folder.id),
        testID: `file-picker-folder-${folder.id}`,
      }}
    >
      <FilePickerFolderContents
        data={data}
        depth={depth + 1}
        folderId={folder.id}
        key={folder.id}
      />
    </FileTree.Folder>
  );
}

/** Like the workspace tree, folder contents scroll with their parent rather than nesting scrollers. */
function FilePickerFolderContents({
  data,
  depth,
  folderId,
}: {
  data: FilePickerListData;
  depth: number;
  folderId: string;
}) {
  const { t } = useTranslation();
  const directory = useFilePickerDirectory(folderId, data.folders);
  return (
    <View testID={`file-picker-folder-contents-${folderId}`}>
      {directory.items.map((item) => (
        <FilePickerItem data={data} depth={depth} item={item} key={filePickerItemKey(item)} />
      ))}
      <FileTree.FolderFooter depth={depth}>
        {directory.error ? (
          <FilePickerError onRetry={directory.refresh} />
        ) : directory.isLoading || directory.isLoadingMore ? (
          <FileTree.Feedback placement="inline">
            <ContentState.Loading layout="row" title={t('chat.filePicker.loading')} />
          </FileTree.Feedback>
        ) : directory.hasNext ? (
          <ContentStack align="start">
            <Button onPress={() => void directory.loadNext()} size="sm" variant="ghost">
              {t('workspace.loadMore')}
            </Button>
          </ContentStack>
        ) : null}
      </FileTree.FolderFooter>
    </View>
  );
}

function FilePickerError({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const { t } = useTranslation();
  return (
    <ContentState.Error
      primaryAction={{ children: t('common.retry'), onPress: () => void onRetry() }}
      title={t('chat.filePicker.loadFailed')}
    />
  );
}

function FilePickerFileRow({
  depth,
  isAttached,
  isSelected,
  isSelectionLimitReached,
  item,
  modifiedDate,
  onToggle,
}: {
  depth: number;
  isAttached: boolean;
  isSelected: boolean;
  isSelectionLimitReached: boolean;
  item: ResolvedFileEntry;
  modifiedDate: string;
  onToggle: (file: ResolvedFileEntry) => void;
}) {
  const { t } = useTranslation();
  const isLimitDisabled = !isAttached && !isSelected && isSelectionLimitReached;

  const description = !item.uri
    ? t('filePreview.unavailable')
    : isAttached
      ? t('chat.filePicker.alreadyAdded')
      : t('chat.filePicker.modifiedAt', { date: modifiedDate });

  return (
    <FileTree.FileChoice
      depth={depth}
      availability={isLimitDisabled ? 'limit' : isAttached || !item.uri ? 'unavailable' : 'enabled'}
      name={item.libraryFile?.name ?? item.entry.filename}
      description={description}
      selected={isAttached || isSelected}
      preview={<FileEntryIcon item={item} />}
      recyclingKey={item.entry.id}
      onPress={() => onToggle(item)}
      choiceTestID={`file-picker-entry-${item.entry.id}`}
    />
  );
}
