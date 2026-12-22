import { createContext, use } from 'react';

export type LibraryMasterDetailSelectOptions = {
  /** Keep this preview active even when the entry is outside the left pane's visible list. */
  allowOutsideList?: boolean;
};

export type LibraryMasterDetailState = {
  isListCollapsed: boolean;
  isMasterDetail: boolean;
  isOutsideListSelection: boolean;
  selectFile: (fileEntryId: string | null, options?: LibraryMasterDetailSelectOptions) => void;
  selectedFileId: string | null;
  toggleListCollapsed: () => void;
};

export const LibraryMasterDetailContext = createContext<LibraryMasterDetailState | null>(null);

export function useLibraryMasterDetail(): LibraryMasterDetailState | null {
  return use(LibraryMasterDetailContext);
}
