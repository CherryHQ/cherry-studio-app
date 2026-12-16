import {
  ContentState,
  type MenuItem,
  EmptyIllustration,
  FileCollection,
} from '@cherrystudio/ui/components';
import { useResetScrollOnChange } from '@cherrystudio/ui/utils';
import { type LegendListRef, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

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
import type { ResolvedFile } from '@/shared/contracts/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import {
  type FileLibraryEntry,
  type FileLibraryFilter,
  useFileEntries,
} from '../hooks/useFileEntries';
import type { LibrarySelection } from '../hooks/useFileLibraryItemActions';
import type { OpenLibraryFileOptions, OpenLibraryFileTarget } from '../hooks/useOpenLibraryFile';
import { fileLibrarySelectionScope } from '../utils/constants';
import { FileLibraryFolderItem } from './FileLibraryFolderItem';
import { FileLibraryRow } from './FileLibraryRow';
import { FileLibrarySelectionControls } from './FileLibrarySelectionControls';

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
  openLibraryFile: (file: OpenLibraryFileTarget, options?: OpenLibraryFileOptions) => Promise<void>;
  searchQuery?: string;
};

type FileLibraryListItem =
  | { kind: 'folder'; folder: FileFolder }
  | { kind: 'file'; file: FileLibraryEntry };

type FileLibraryListExtraData = {
  activeFileId: string | null;
  directory: FileLibraryListProps['directory'];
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
  openLibraryFile,
  searchQuery = '',
}: FileLibraryListProps) {
  const { t, i18n } = useTranslation();
  const isSearchPending = isSearching && !searchQuery;
  const listRef = useResetScrollOnChange<LegendListRef>(
    JSON.stringify([Boolean(directory), folderId, searchQuery]),
  );
  const file = useBackendModule('file');
  const bottomInset = useListBottomInset();
  const pendingDeletionIds = usePendingDeletionIds(fileLibrarySelectionScope);
  const { toggleId } = useSelectionActions();
  const { isEditing, selectedIds } = useSelectionState();
  const { entries, error, isLoading, isLoadingMore, loadMore, refresh } = useFileEntries(filter, {
    enabled: !isSearchPending,
    folderId: isSearching ? undefined : folderId,
    search: searchQuery || undefined,
  });
  const visibleEntries = useMemo(
    () =>
      pendingDeletionIds.size === 0
        ? entries
        : entries.filter((item) => !pendingDeletionIds.has(item.entry.id)),
    [entries, pendingDeletionIds],
  );
  const listItems = useMemo<FileLibraryListItem[]>(
    () => [
      ...(directory?.folders ?? []).map((folder) => ({
        kind: 'folder' as const,
        folder,
      })),
      ...(isSearchPending || isLoading ? [] : visibleEntries).map((file) => ({
        kind: 'file' as const,
        file,
      })),
    ],
    [directory?.folders, isLoading, isSearchPending, visibleEntries],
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
      getAllIds: () => visibleEntries.map((item) => item.entry.id),
    }),
    [file, refresh, visibleEntries],
  );
  useRegisterSelectionSource(fileLibrarySelectionScope, selectionSource);
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    [locale],
  );
  const masterDetail = useLibraryMasterDetail();
  const visibleFileIds = useMemo(
    () => visibleEntries.map((item) => item.entry.id),
    [visibleEntries],
  );
  const listScopeKey = JSON.stringify([Boolean(directory), folderId ?? null, filter, searchQuery]);
  useAutoSelectMasterFile(visibleFileIds, isSearchPending || isLoading, listScopeKey);
  const activeFileId = masterDetail?.isMasterDetail ? masterDetail.selectedFileId : null;

  const listExtraData = useMemo<FileLibraryListExtraData>(
    () => ({
      activeFileId,
      directory,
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
      directory,
      folderPaths,
      dateFormatter,
      getMenuItems,
      isEditing,
      openLibraryFile,
      selectedIds,
      toggleId,
    ],
  );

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
      ) : isSearchPending || isLoading || isLoadingMore ? (
        <FileCollection.Loading testID="file-library-skeleton" />
      ) : (
        <FileCollection.Feedback>
          <ContentState.Empty
            icon={<EmptyIllustration scene={isSearching ? 'search' : 'collection'} />}
            prominence="prominent"
            testID="file-library-empty"
            title={t(isSearching ? 'library.searchEmpty' : 'library.empty')}
          />
        </FileCollection.Feedback>
      ),
    [error, isLoading, isLoadingMore, isSearchPending, isSearching, refresh, t],
  );
  const listFooter = useMemo(
    () =>
      visibleEntries.length === 0 ? null : error ? (
        <FileCollection.Feedback footer>
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
            title={t('library.loadFailed')}
          />
        </FileCollection.Feedback>
      ) : isLoadingMore ? (
        <FileCollection.Loading testID="file-library-skeleton" footer />
      ) : null,
    [error, isLoadingMore, refresh, t, visibleEntries.length],
  );

  return (
    <>
      <FileCollection.List
        bottomInset={bottomInset}
        ref={listRef}
        data={listItems}
        extraData={listExtraData}
        keyExtractor={libraryItemKeyExtractor}
        getItemType={libraryItemType}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={
          directory?.folders.length && visibleEntries.length === 0
            ? error || isSearchPending || isLoading || isLoadingMore
              ? listEmpty
              : null
            : listFooter
        }
        onEndReached={loadMore}
        renderItem={renderLibraryItem}
        testID="file-library-list"
      />
      <FileLibrarySelectionControls
        refresh={refresh}
        fileOrder={entries.map((file) => file.entry.id)}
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
        menuItems={data.isEditing ? [] : data.getMenuItems({ kind: 'folder', folder: item.folder })}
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
  const menuItems =
    !data.isEditing && item.libraryFile
      ? data.getMenuItems({ kind: 'file', file: item.libraryFile })
      : [];
  return (
    <FileLibraryRow
      isActive={data.activeFileId === item.entry.id}
      isEditing={data.isEditing}
      isSelected={data.selectedIds.has(item.entry.id)}
      item={item}
      location={location}
      menuItems={menuItems}
      modifiedDate={data.dateFormatter.format(item.entry.updatedAt)}
      onOpen={data.onOpen}
      onToggle={data.onToggle}
    />
  );
}
