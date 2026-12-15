import { EmptyIllustration, FileCollection } from '@cherrystudio/ui/components';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppSearch } from '@/frontend/appShell/search';
import { FileEntryIcon } from '@/frontend/components/FileEntryPreview';
import { useApiClient, useBackendModule } from '@/frontend/data';

import {
  fetchLibrarySearchPage,
  type FileLibrarySearchItem,
  LIBRARY_RECENT_LIMIT,
  LIBRARY_SEARCH_LIMIT,
} from './fileLibrarySearch';
import type { OpenLibraryFileOptions, OpenLibraryFileTarget } from './useOpenLibraryFile';

export function useFileLibrarySearch(
  folderPaths: ReadonlyMap<string, string>,
  openLibraryFile: (file: OpenLibraryFileTarget, options?: OpenLibraryFileOptions) => Promise<void>,
) {
  const { i18n, t } = useTranslation();
  const { open: openSearch } = useAppSearch();
  const apiClient = useApiClient();
  const fileModule = useBackendModule('file');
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

  const openSelectedFile = useCallback(
    (item: FileLibrarySearchItem) => {
      void openLibraryFile({ entry: item.file.entry, uri: item.uri }, { allowOutsideList: true });
    },
    [openLibraryFile],
  );

  return useCallback(() => {
    void openSearch<FileLibrarySearchItem>({
      debounceMs: 200,
      emptyIcon: <EmptyIllustration scene="search" size="section" />,
      emptyText: t('library.searchEmpty'),
      getAccessibilityLabel: (item) => {
        const name = item.file.name || item.file.entry.filename;
        const description = formatSearchItemDescription(item, folderPaths, dateFormatter, t);
        return `${name}, ${description}`;
      },
      isItemDisabled: (item) => !item.uri,
      keyExtractor: (item) => item.file.id,
      loadRecent: async ({ signal }) => {
        const { items } = await fetchLibrarySearchPage(apiClient, fileModule.resolveUris, {
          limit: LIBRARY_RECENT_LIMIT,
          signal,
        });
        return {
          groups: items.length ? [{ items, key: 'recent', title: t('library.browse.recent') }] : [],
        };
      },
      placeholder: t('library.search'),
      renderItem: (item) => (
        <FileLibrarySearchResultRow
          dateFormatter={dateFormatter}
          folderPaths={folderPaths}
          item={item}
        />
      ),
      search: async ({ cursor, query, signal }) => {
        const { items, nextCursor } = await fetchLibrarySearchPage(
          apiClient,
          fileModule.resolveUris,
          {
            cursor,
            limit: LIBRARY_SEARCH_LIMIT,
            query,
            signal,
          },
        );
        return { groups: [{ items, key: 'files' }], nextCursor };
      },
    }).then((outcome) => {
      if (outcome.type === 'selected') {
        openSelectedFile(outcome.item);
      }
    });
  }, [
    apiClient,
    dateFormatter,
    fileModule.resolveUris,
    folderPaths,
    openSearch,
    openSelectedFile,
    t,
  ]);
}

function formatSearchItemDescription(
  item: FileLibrarySearchItem,
  folderPaths: ReadonlyMap<string, string>,
  dateFormatter: Intl.DateTimeFormat,
  t: (key: string, options?: Record<string, string>) => string,
) {
  if (!item.uri) {
    return t('filePreview.unavailable');
  }
  const modifiedDate = dateFormatter.format(item.file.entry.updatedAt);
  const location = item.file.folderId ? folderPaths.get(item.file.folderId) : undefined;
  return location
    ? t('library.locationAndDate', { date: modifiedDate, location })
    : t('library.modifiedAt', { date: modifiedDate });
}

function FileLibrarySearchResultRow({
  dateFormatter,
  folderPaths,
  item,
}: {
  dateFormatter: Intl.DateTimeFormat;
  folderPaths: ReadonlyMap<string, string>;
  item: FileLibrarySearchItem;
}) {
  const { t } = useTranslation();
  const name = item.file.name || item.file.entry.filename;
  const description = formatSearchItemDescription(item, folderPaths, dateFormatter, t);

  return (
    <FileCollection.Result
      description={description}
      name={name}
      preview={
        <FileEntryIcon
          item={{
            entry: item.file.entry,
            libraryFile: item.file,
            previewUri: item.previewUri,
            uri: item.uri,
          }}
        />
      }
    />
  );
}
