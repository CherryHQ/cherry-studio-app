export type FileLibraryBrowseMode = 'recent' | 'folders';

export const fileLibrarySelectionScope = 'file-library';

/** Keep sparse filters paging until they cover a viewport or exhaust the library. */
export const fileLibraryMinVisibleRows = 10;

export const fileLibrarySearchMaxLength = 255;
