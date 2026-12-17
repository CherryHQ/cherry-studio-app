import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { ContentState, Tabs, FileCollection } from '@cherrystudio/ui/components';
import { useHeaderInset } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useLocalEdgeBack } from '@/frontend/appShell/navigationShell/state';
import {
  FileFolderBreadcrumbs,
  fileFolderAncestors,
} from '@/frontend/components/FileFolderBreadcrumbs';
import { FileFolderPicker, useCreateFileFolder } from '@/frontend/components/FileFolderPicker';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import { SaveMiniAppSheet } from '@/frontend/components/MiniAppBadge';
import {
  SelectionProvider,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import { useQuery } from '@/frontend/data/hooks';
import { useDebouncedValue } from '@/frontend/hooks/useDebouncedValue';
import type { LibraryFile } from '@/shared/data/types/fileLibrary';

import { AudioTranscriptionSheet } from './components/AudioTranscriptionSheet';
import { FileLibraryList } from './components/FileLibraryList';
import { useAudioTranscription } from './hooks/useAudioTranscription';
import type { FileLibraryFilter } from './hooks/useFileEntries';
import { useFileLibraryItemActions } from './hooks/useFileLibraryItemActions';
import { useOpenLibraryFile } from './hooks/useOpenLibraryFile';
import { fileLibrarySearchMaxLength, type FileLibraryBrowseMode } from './utils/constants';

const filterOrder: readonly FileLibraryFilter[] = ['all', 'image', 'document', 'sharing'];
const filterLabelKeys: Record<FileLibraryFilter, string> = {
  all: 'library.filter.all',
  sharing: 'library.filter.sharing',
  document: 'library.filter.documents',
  image: 'library.filter.images',
};

/** Recents spans the library; directory browsing retains its own location. */
function FileLibraryScreenBody() {
  const { t } = useTranslation();
  const router = useRouter();
  const contentTopInset = useHeaderInset(useHeaderHeight());
  const [browseMode, setBrowseMode] = useState<FileLibraryBrowseMode>('recent');
  const isBrowsingFolders = browseMode === 'folders';
  const [folderId, setFolderId] = useState<string | null>(null);
  const [miniAppSource, setMiniAppSource] = useState<LibraryFile | null>(null);
  const transcription = useAudioTranscription();
  const itemActions = useFileLibraryItemActions(transcription.start, setMiniAppSource);
  const { moving } = itemActions;
  const folders = useQuery('/files/folders');
  const { requestCreate, isCreating } = useCreateFileFolder(isBrowsingFolders ? folderId : null);
  const currentFolder = folders.data?.find((folder) => folder.id === folderId);
  const childFolders = useMemo(
    () => (folders.data ?? []).filter((folder) => folder.parentId === folderId),
    [folderId, folders.data],
  );
  const folderPaths = useMemo(() => {
    const byId = new Map((folders.data ?? []).map((folder) => [folder.id, folder]));
    return new Map(
      (folders.data ?? []).map((folder) => [
        folder.id,
        fileFolderAncestors(folder.id, byId)
          .map((ancestor) => ancestor.name)
          .join(' / '),
      ]),
    );
  }, [folders.data]);

  const [filter, setFilter] = useState<FileLibraryFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState<string | null>(null);
  const trimmedSearch = searchText.trim();
  const isSearching = trimmedSearch.length > 0;
  const settledSearch = useDebouncedValue(trimmedSearch, 200);
  const debouncedSearch = !trimmedSearch
    ? ''
    : submittedSearch === trimmedSearch
      ? submittedSearch
      : settledSearch;
  const isSearchPending = isSearching && debouncedSearch !== trimmedSearch;
  const { enterEditing, exitEditing } = useSelectionActions();
  const { isEditing, selectedIds } = useSelectionState();
  const openLibraryFile = useOpenLibraryFile();

  const handleSearchChange = useCallback((value: string) => {
    setSearchText(value);
    setSubmittedSearch(null);
  }, []);

  const handleSearchClear = useCallback(() => {
    setSearchText('');
    setSubmittedSearch(null);
  }, []);

  const handleSearchSubmit = useCallback((value: string) => {
    setSearchText(value);
    setSubmittedSearch(value.trim() || null);
  }, []);

  const openFolder = useCallback(
    (id: string | null) => {
      exitEditing();
      setFolderId(id);
    },
    [exitEditing],
  );
  const navigateToParentFolder = useCallback(() => {
    openFolder(currentFolder?.parentId ?? null);
  }, [currentFolder?.parentId, openFolder]);
  const hasLocalBack = isSearching || (isBrowsingFolders && Boolean(folderId));
  const handleLocalBack = isSearching ? handleSearchClear : navigateToParentFolder;
  useFocusedBackPress(handleLocalBack, hasLocalBack && !isEditing);
  useLocalEdgeBack(handleLocalBack, hasLocalBack && !isEditing);
  const directory = useMemo(
    () =>
      !isSearching && isBrowsingFolders ? { folders: childFolders, onOpen: openFolder } : undefined,
    [childFolders, isBrowsingFolders, isSearching, openFolder],
  );

  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('common.more'),
        icon: EllipsisIcon,
        items: [
          { id: 'library-select', label: t('library.selection.start'), onPress: enterEditing },
          ...(!isSearching && isBrowsingFolders
            ? [
                {
                  id: 'library-new-folder',
                  label: t('library.folders.create'),
                  disabled: isCreating,
                  onPress: requestCreate,
                },
              ]
            : []),
          {
            id: 'library-trash',
            label: t('trash.title'),
            onPress: () => router.push('/trash'),
          },
        ],
        key: 'library-actions',
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        type: 'menu',
      },
    ],
    [enterEditing, isBrowsingFolders, isCreating, isSearching, requestCreate, router, t],
  );
  return (
    <>
      <RouteHeader
        onBack={hasLocalBack ? handleLocalBack : undefined}
        rightActions={rightActions}
        selection={isEditing ? { onExit: exitEditing, selectedCount: selectedIds.size } : undefined}
        title={
          !isSearching && isBrowsingFolders
            ? (currentFolder?.name ?? t('library.title'))
            : t('library.title')
        }
      />
      <FileCollection topInset={contentTopInset}>
        {isEditing ? null : (
          <FileCollection.Header>
            <InlineSearch
              layout="embedded"
              maxLength={fileLibrarySearchMaxLength}
              onChangeText={handleSearchChange}
              onSubmit={handleSearchSubmit}
              placeholder={t('library.search')}
              testID="file-library-search"
              value={searchText}
            />
            {isSearching ? null : (
              <Tabs
                accessibilityLabel={t('library.browse.label')}
                items={[
                  {
                    label: t('library.browse.recent'),
                    value: 'recent',
                    testID: 'file-library-recent',
                  },
                  {
                    label: t('library.browse.folders'),
                    value: 'folders',
                    testID: 'file-library-folders',
                  },
                ]}
                onValueChange={(value) => {
                  exitEditing();
                  setBrowseMode(value);
                }}
                testID="file-library-browse"
                value={browseMode}
              />
            )}
            <FileCollection.Filters
              accessibilityLabel={t('library.filter.label')}
              value={filter}
              items={filterOrder.map((value) => ({
                value,
                label: t(filterLabelKeys[value]),
                testID: `file-library-filter-${value}`,
              }))}
              onValueChange={(value) => {
                exitEditing();
                setFilter(value);
              }}
            />
            {!isSearching && isBrowsingFolders && folderId ? (
              <FileFolderBreadcrumbs
                folderId={folderId}
                folders={folders.data ?? []}
                onNavigate={openFolder}
              />
            ) : null}
            {folders.error ? (
              <ContentState.Error
                title={t('library.loadFailed')}
                primaryAction={{
                  children: t('common.retry'),
                  onPress: () => void folders.refetch(),
                }}
              />
            ) : null}
          </FileCollection.Header>
        )}
        <FileLibraryList
          directory={directory}
          folderId={isSearching || !isBrowsingFolders ? undefined : folderId}
          folderPaths={isSearching || !isBrowsingFolders ? folderPaths : undefined}
          getMenuItems={itemActions.getMenuItems}
          filter={filter}
          isSearching={isSearching}
          isSearchPending={isSearchPending}
          openLibraryFile={openLibraryFile}
          searchQuery={isSearchPending ? '' : debouncedSearch}
        />
      </FileCollection>
      {transcription.state ? (
        <AudioTranscriptionSheet
          state={transcription.state}
          onClose={transcription.close}
          onRetry={() => transcription.state && transcription.start(transcription.state.file)}
        />
      ) : null}
      {moving ? (
        <FileFolderPicker
          excludedFolderId={moving.kind === 'folder' ? moving.folder.id : undefined}
          isSaving={itemActions.isPending}
          onClose={itemActions.closeMove}
          onSelect={(destination) => void itemActions.move(moving, destination)}
          selectedFolderId={
            moving.kind === 'folder' ? moving.folder.parentId : moving.file.folderId
          }
        />
      ) : null}
      {miniAppSource ? (
        <SaveMiniAppSheet
          defaultName={miniAppSource.name.replace(/\.(html?|xhtml)$/i, '')}
          fileEntryId={miniAppSource.entry.id}
          onClose={() => setMiniAppSource(null)}
          onSaved={(saved) =>
            router.push({ pathname: '/mini-apps/[appId]', params: { appId: saved.id } })
          }
          open
        />
      ) : null}
    </>
  );
}

export function FileLibraryScreen() {
  return (
    <SelectionProvider>
      <FileLibraryScreenBody />
    </SelectionProvider>
  );
}
