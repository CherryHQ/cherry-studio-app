import {
  ContentState,
  type MenuItem,
  EmptyIllustration,
  FileCollection,
} from '@cherrystudio/ui/components';
import { useResetScrollOnChange } from '@cherrystudio/ui/utils';
import { type LegendListRef, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useCallback, useMemo } from 'react';
import { type AccessibilityActionInfo } from 'react-native';

import { useLibraryMasterDetail } from '@/frontend/appShell/pane/state';
import {
  type SelectionSource,
  useListBottomInset,
  usePendingDeletionIds,
  useRegisterSelectionSource,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import { useBackendModule } from '@/frontend/data';
import { useAutoSelectMasterFile } from '@/frontend/hooks/file';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';
import { isAudioMediaType } from '@/shared/utils/audioFileTypes';

import {
  type FileLibraryEntry,
  type FileLibraryFilter,
  useFileEntries,
} from '../../hooks/useFileEntries';
import type { LibrarySelection } from '../../hooks/useFileLibraryItemActions';
import { fileLibrarySelectionScope } from '../../utils/constants';
import { FileLibraryFolderItem } from '../FileLibraryFolderItem';
import { FileLibraryRow } from '../FileLibraryRow';
import { FileLibrarySelectionControls } from '../FileLibrarySelectionControls';

type FileLibraryListProps = {
  folderId?: string | null;
  directory?: {
    folders: readonly FileFolder[];
    onOpen: (folderId: string) => void;
  };
  folderPaths?: ReadonlyMap<string, string>;
  getMenuItems: (selection: LibrarySelection) => MenuItem[];
  filter: FileLibraryFilter;
  isSearching?: boolean;
  isSearchPending?: boolean;
  isUploading?: boolean;
  onUploadFiles?: () => Promise<void>;
  onUploadPhotos?: () => Promise<void>;
  openLibraryFile: (file: ResolvedFile) => Promise<void>;
  searchQuery?: string;
};

type FileLibraryListItem =
  | { kind: 'folder'; folder: FileFolder }
  | { kind: 'file'; file: FileLibraryEntry };

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

function toAccessibilityActions(items: readonly MenuItem[]): AccessibilityActionInfo[] {
  return items
    .filter((item) => !item.disabled)
    .map((item) => ({ label: item.label, name: item.id }));
}

type FileLibraryListExtraData = {
  activeFileId: string | null;
  audioFileAccessibilityActions?: readonly AccessibilityActionInfo[];
  directory: FileLibraryListProps['directory'];
  fileAccessibilityActions?: readonly AccessibilityActionInfo[];
  folderAccessibilityActions?: readonly AccessibilityActionInfo[];
  folderPaths: FileLibraryListProps['folderPaths'];
  getMenuItems: (selection: LibrarySelection) => MenuItem[];
  dateFormatter: Intl.DateTimeFormat;
  isEditing: boolean;
  onOpen: (file: ResolvedFile) => void;
  onToggle: (fileEntryId: string) => void;
  selectedIds: ReadonlySet<string>;
};

/** Folders and files share one result list below the common browser controls. */
export function FileLibraryList({
  folderId,
  directory,
  folderPaths,
  getMenuItems,
  filter,
  isSearching = false,
  isSearchPending = false,
  isUploading = false,
  onUploadFiles,
  onUploadPhotos,
  openLibraryFile,
  searchQuery = '',
}: FileLibraryListProps) {
  const { t, format } = useI18n();
  const listRef = useResetScrollOnChange<LegendListRef>(
    JSON.stringify([Boolean(directory), folderId, searchQuery]),
  );
  const file = useBackendModule('file');
  const bottomInset = useListBottomInset();
  const pendingDeletionIds = usePendingDeletionIds(fileLibrarySelectionScope);
  const { toggleId } = useSelectionActions();
  const { isEditing, selectedIds } = useSelectionState();
  const { entries, error, isLoading, isLoadingMore, isPlaceholderData, loadMore, refresh } =
    useFileEntries(filter, {
      enabled: !isSearchPending,
      folderId,
      search: searchQuery || undefined,
    });
  const displayedEntries = useMemo(() => {
    if (isSearchPending || isLoading) return [];
    return pendingDeletionIds.size === 0
      ? entries
      : entries.filter((item) => !pendingDeletionIds.has(item.entry.id));
  }, [entries, isLoading, isSearchPending, pendingDeletionIds]);
  const listItems = useMemo<FileLibraryListItem[]>(
    () => [
      ...(directory?.folders ?? []).map((folder) => ({
        kind: 'folder' as const,
        folder,
      })),
      ...displayedEntries.map((file) => ({
        kind: 'file' as const,
        file,
      })),
    ],
    [directory?.folders, displayedEntries],
  );
  const selectionSource = useMemo<SelectionSource>(
    () => ({
      copy: {
        deleteFailed: 'library.selection.deleteFailed',
        deleteMessage: 'library.selection.deleteMessage',
        deleteTitle: 'library.selection.deleteTitle',
      },
      deleteSelected: async (ids) => {
        const results = await Promise.allSettled(ids.map((id) => file.moveToTrash(id)));
        // Keep optimistic hides until the list reflects every committed deletion,
        // including the successful files in a partially failed batch.
        await refresh();
        const firstFailure = results.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        if (firstFailure) {
          throw firstFailure.reason;
        }
      },
      getAllIds: () => displayedEntries.map((item) => item.entry.id),
    }),
    [displayedEntries, file, refresh],
  );
  useRegisterSelectionSource(fileLibrarySelectionScope, selectionSource);
  const dateFormatter = useMemo(
    () =>
      format.dateFormatter({
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    [format],
  );
  const masterDetail = useLibraryMasterDetail();
  const visibleFileIds = useMemo(
    () => displayedEntries.map((item) => item.entry.id),
    [displayedEntries],
  );
  const listScopeKey = JSON.stringify([Boolean(directory), folderId ?? null, filter, searchQuery]);
  const menuDismissKey = JSON.stringify([isEditing, listScopeKey]);
  useAutoSelectMasterFile(
    visibleFileIds,
    isSearchPending || isLoading || isPlaceholderData,
    listScopeKey,
  );
  const activeFileId = masterDetail?.isMasterDetail ? masterDetail.selectedFileId : null;

  const folders = directory?.folders;
  const resolveHostedMenuItems = useCallback(
    (targetKey: string): readonly MenuItem[] => {
      if (isEditing) return EMPTY_MENU_ITEMS;
      if (targetKey.startsWith('folder:')) {
        const targetFolderId = targetKey.slice(7);
        const folder = folders?.find((candidate) => candidate.id === targetFolderId);
        return folder ? getMenuItems({ kind: 'folder', folder }) : EMPTY_MENU_ITEMS;
      }
      if (targetKey.startsWith('file:')) {
        const targetFileId = targetKey.slice(5);
        const entry = displayedEntries.find(
          (candidate) => candidate.libraryFile?.id === targetFileId,
        );
        return entry?.libraryFile
          ? getMenuItems({ kind: 'file', file: entry.libraryFile })
          : EMPTY_MENU_ITEMS;
      }
      return EMPTY_MENU_ITEMS;
    },
    [displayedEntries, folders, getMenuItems, isEditing],
  );

  const sampleFolder = directory?.folders[0];
  const sampleFile = useMemo(
    () =>
      displayedEntries.find(
        (candidate) => candidate.libraryFile && !isAudioMediaType(candidate.entry.mediaType),
      )?.libraryFile,
    [displayedEntries],
  );
  const sampleAudioFile = useMemo(
    () =>
      displayedEntries.find(
        (candidate) => candidate.libraryFile && isAudioMediaType(candidate.entry.mediaType),
      )?.libraryFile,
    [displayedEntries],
  );
  const folderAccessibilityActions = useMemo(
    () =>
      !isEditing && sampleFolder
        ? toAccessibilityActions(getMenuItems({ kind: 'folder', folder: sampleFolder }))
        : undefined,
    [getMenuItems, isEditing, sampleFolder],
  );
  const fileAccessibilityActions = useMemo(
    () =>
      !isEditing && sampleFile
        ? toAccessibilityActions(getMenuItems({ kind: 'file', file: sampleFile }))
        : undefined,
    [getMenuItems, isEditing, sampleFile],
  );
  const audioFileAccessibilityActions = useMemo(
    () =>
      !isEditing && sampleAudioFile
        ? toAccessibilityActions(getMenuItems({ kind: 'file', file: sampleAudioFile }))
        : undefined,
    [getMenuItems, isEditing, sampleAudioFile],
  );

  const listExtraData = useMemo<FileLibraryListExtraData>(
    () => ({
      activeFileId,
      audioFileAccessibilityActions,
      directory,
      fileAccessibilityActions,
      folderAccessibilityActions,
      folderPaths,
      dateFormatter,
      getMenuItems,
      isEditing,
      onOpen: (resolvedFile) => void openLibraryFile(resolvedFile),
      onToggle: toggleId,
      selectedIds,
    }),
    [
      activeFileId,
      audioFileAccessibilityActions,
      directory,
      fileAccessibilityActions,
      folderAccessibilityActions,
      folderPaths,
      dateFormatter,
      getMenuItems,
      isEditing,
      openLibraryFile,
      selectedIds,
      toggleId,
    ],
  );

  const canUploadFilesFromEmpty = !isEditing && !isSearching && filter !== 'sharing';
  const canUploadPhotosFromEmpty = canUploadFilesFromEmpty && filter !== 'document';
  // A kind tab with nothing in it yet is still filling itself, so it shows the
  // same placeholders as the first load rather than claiming the library is
  // empty.
  const listEmpty = useMemo(
    () =>
      error ? (
        <FileCollection.Feedback>
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
            title={t('library.loadFailed')}
          />
        </FileCollection.Feedback>
      ) : isSearchPending || isLoading || isLoadingMore || isPlaceholderData ? (
        <FileCollection.Loading testID="file-library-skeleton" />
      ) : (
        <FileCollection.Feedback>
          <ContentState.Empty
            icon={<EmptyIllustration scene={isSearching ? 'search' : 'collection'} />}
            primaryAction={
              canUploadFilesFromEmpty && onUploadFiles
                ? {
                    children: t('library.upload.files'),
                    disabled: isUploading,
                    onPress: () => void onUploadFiles(),
                    testID: 'file-library-empty-upload-files',
                  }
                : undefined
            }
            prominence="prominent"
            secondaryAction={
              canUploadPhotosFromEmpty && onUploadPhotos
                ? {
                    children: t('library.upload.photos'),
                    disabled: isUploading,
                    onPress: () => void onUploadPhotos(),
                    testID: 'file-library-empty-upload-photos',
                  }
                : undefined
            }
            testID="file-library-empty"
            title={t(isSearching ? 'library.searchEmpty' : 'library.empty')}
          />
        </FileCollection.Feedback>
      ),
    [
      canUploadFilesFromEmpty,
      canUploadPhotosFromEmpty,
      error,
      isLoading,
      isLoadingMore,
      isPlaceholderData,
      isSearchPending,
      isSearching,
      isUploading,
      onUploadFiles,
      onUploadPhotos,
      refresh,
      t,
    ],
  );
  const listFooter = useMemo(
    () =>
      displayedEntries.length === 0 ? null : error ? (
        <FileCollection.Feedback footer>
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
            title={t('library.loadFailed')}
          />
        </FileCollection.Feedback>
      ) : isLoadingMore ? (
        <FileCollection.Loading testID="file-library-skeleton" footer />
      ) : null,
    [displayedEntries.length, error, isLoadingMore, refresh, t],
  );

  return (
    <>
      <FileCollection.MenuHost dismissKey={menuDismissKey} resolveItems={resolveHostedMenuItems}>
        <FileCollection.List
          bottomInset={bottomInset}
          ref={listRef}
          data={listItems}
          extraData={listExtraData}
          keyExtractor={libraryItemKeyExtractor}
          getItemType={libraryItemType}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={
            directory?.folders.length && displayedEntries.length === 0
              ? error || isLoading || isLoadingMore
                ? listEmpty
                : null
              : listFooter
          }
          onEndReached={loadMore}
          renderItem={renderLibraryItem}
          testID="file-library-list"
        />
      </FileCollection.MenuHost>
      <FileLibrarySelectionControls
        refresh={refresh}
        fileOrder={displayedEntries.map((file) => file.entry.id)}
      />
    </>
  );
}

function libraryItemKeyExtractor(item: FileLibraryListItem) {
  return item.kind === 'folder' ? `folder:${item.folder.id}` : `file:${item.file.entry.id}`;
}

function libraryItemType(item: FileLibraryListItem) {
  return item.kind;
}

function renderLibraryItem({ extraData, item }: LegendListRenderItemProps<FileLibraryListItem>) {
  const data = extraData as FileLibraryListExtraData;
  if (item.kind === 'folder') {
    return data.directory ? (
      <FileLibraryFolderItem
        disabled={data.isEditing}
        folder={item.folder}
        getMenuItems={data.getMenuItems}
        menuAccessibilityActions={data.folderAccessibilityActions}
        modifiedDate={data.dateFormatter.format(item.folder.updatedAt)}
        onOpen={data.directory.onOpen}
      />
    ) : null;
  }
  return <FileItem item={item.file} data={data} />;
}

function FileItem({ item, data }: { item: FileLibraryEntry; data: FileLibraryListExtraData }) {
  // Files at the top level are simply in the library and need no location.
  const location = item.libraryFile?.folderId
    ? data.folderPaths?.get(item.libraryFile.folderId)
    : undefined;
  const menuAccessibilityActions = isAudioMediaType(item.entry.mediaType)
    ? data.audioFileAccessibilityActions
    : data.fileAccessibilityActions;
  return (
    <FileLibraryRow
      getMenuItems={data.getMenuItems}
      isActive={data.activeFileId === item.entry.id}
      isEditing={data.isEditing}
      isSelected={data.selectedIds.has(item.entry.id)}
      item={item}
      location={location}
      menuAccessibilityActions={menuAccessibilityActions}
      modifiedDate={data.dateFormatter.format(item.entry.updatedAt)}
      onOpen={data.onOpen}
      onToggle={data.onToggle}
    />
  );
}
