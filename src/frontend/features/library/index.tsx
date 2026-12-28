import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { ContentState, FileCollection } from '@cherrystudio/ui/components';
import { useHeaderInset } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useMemo, useState } from 'react';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useLocalEdgeBack } from '@/frontend/appShell/navigationShell/state';
import {
  FileFolderBreadcrumbs,
  fileFolderAncestors,
} from '@/frontend/components/FileFolderBreadcrumbs';
import { FileFolderPicker, useCreateFileFolder } from '@/frontend/components/FileFolderPicker';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import {
  SelectionProvider,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import { useQuery } from '@/frontend/data/hooks';
import { useDebouncedValue } from '@/frontend/hooks/useDebouncedValue';
import { useI18n, type TextKey } from '@/frontend/i18n';

import { AudioTranscriptionSheet } from './components/AudioTranscriptionSheet';
import { FileLibraryList } from './components/FileLibraryList';
import { useAudioTranscription } from './hooks/useAudioTranscription';
import type { FileLibraryFilter } from './hooks/useFileEntries';
import { useFileLibraryItemActions } from './hooks/useFileLibraryItemActions';
import { useOpenLibraryFile } from './hooks/useOpenLibraryFile';
import { useUploadLibraryFiles } from './hooks/useUploadLibraryFiles';
import { fileLibrarySearchMaxLength } from './utils/constants';

const filterOrder: readonly FileLibraryFilter[] = ['all', 'image', 'document', 'sharing'];
const filterLabelKeys: Record<FileLibraryFilter, TextKey> = {
  all: 'library.filter.all',
  sharing: 'library.filter.sharing',
  document: 'library.filter.documents',
  image: 'library.filter.images',
};

/** Directory-first library; root kind filters and search span every folder. */
function FileLibraryScreenBody() {
  const { t, format } = useI18n();
  const router = useRouter();
  const contentTopInset = useHeaderInset(useHeaderHeight());
  const [folderId, setFolderId] = useState<string | null>(null);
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
  const isCrossLibraryScope = isSearching || (folderId === null && filter !== 'all');
  const activeFolderId = isSearching ? null : folderId;
  const transcription = useAudioTranscription();
  const itemActions = useFileLibraryItemActions(transcription.start);
  const { moving } = itemActions;
  const folders = useQuery('/files/folders');
  const { requestCreate, isCreating } = useCreateFileFolder(activeFolderId);
  const {
    isUploading,
    progress: uploadProgress,
    uploadFiles,
    uploadPhotos,
  } = useUploadLibraryFiles(activeFolderId);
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
  const hasLocalBack = isSearching || Boolean(folderId);
  const handleLocalBack = isSearching ? handleSearchClear : navigateToParentFolder;
  useFocusedBackPress(handleLocalBack, hasLocalBack && !isEditing);
  useLocalEdgeBack(handleLocalBack, hasLocalBack && !isEditing);
  const directory = useMemo(
    () => (!isCrossLibraryScope ? { folders: childFolders, onOpen: openFolder } : undefined),
    [childFolders, isCrossLibraryScope, openFolder],
  );

  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('common.more'),
        icon: EllipsisIcon,
        items: [
          {
            disabled: isUploading,
            group: 'add',
            id: 'library-upload-files',
            label: t('library.upload.files'),
            onPress: () => void uploadFiles(),
          },
          {
            disabled: isUploading,
            group: 'add',
            id: 'library-upload-photos',
            label: t('library.upload.photos'),
            onPress: () => void uploadPhotos(),
          },
          ...(!isCrossLibraryScope
            ? [
                {
                  disabled: isCreating,
                  group: 'add',
                  id: 'library-new-folder',
                  label: t('library.folders.create'),
                  onPress: requestCreate,
                },
              ]
            : []),
          {
            group: 'manage',
            id: 'library-select',
            label: t('library.selection.start'),
            onPress: enterEditing,
          },
          {
            group: 'manage',
            id: 'library-trash',
            label: t('trash.title'),
            onPress: () => router.push('/trash'),
          },
        ],
        key: 'library-actions',
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        testID: 'file-library-actions',
        type: 'menu',
      },
    ],
    [
      enterEditing,
      isCreating,
      isCrossLibraryScope,
      isUploading,
      requestCreate,
      router,
      t,
      uploadFiles,
      uploadPhotos,
    ],
  );
  return (
    <>
      <RouteHeader
        onBack={hasLocalBack ? handleLocalBack : undefined}
        rightActions={rightActions}
        selection={isEditing ? { onExit: exitEditing, selectedCount: selectedIds.size } : undefined}
        title={!isSearching ? (currentFolder?.name ?? t('library.title')) : t('library.title')}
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
            {!isSearching && folderId ? (
              <FileFolderBreadcrumbs
                folderId={folderId}
                folders={folders.data ?? []}
                onNavigate={openFolder}
              />
            ) : null}
            {uploadProgress ? (
              <ContentState.Loading
                layout="row"
                testID="file-library-upload-progress"
                title={t('library.upload.progress', {
                  completed: format.number(uploadProgress.completed),
                  total: format.number(uploadProgress.total),
                })}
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
          folderId={isCrossLibraryScope ? undefined : folderId}
          folderPaths={isCrossLibraryScope ? folderPaths : undefined}
          getMenuItems={itemActions.getMenuItems}
          filter={filter}
          isSearching={isSearching}
          isSearchPending={isSearchPending}
          isUploading={isUploading}
          onUploadFiles={uploadFiles}
          onUploadPhotos={uploadPhotos}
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
