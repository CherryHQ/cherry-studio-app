import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { LibraryMasterDetailState } from '@/frontend/appShell/pane/state';

import { useAutoSelectMasterFile } from '../useAutoSelectMasterFile';

let mockMasterDetail: LibraryMasterDetailState | null = null;

jest.mock('@/frontend/appShell/pane/state', () => ({
  useLibraryMasterDetail: () => mockMasterDetail,
}));

function Probe({
  isLoading,
  scopeKey,
  visibleFileIds,
}: {
  isLoading: boolean;
  scopeKey?: string;
  visibleFileIds: readonly string[];
}) {
  useAutoSelectMasterFile(visibleFileIds, isLoading, scopeKey);
  return null;
}

describe('useAutoSelectMasterFile', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockMasterDetail = null;
  });

  function renderProbe(
    masterDetail: Partial<LibraryMasterDetailState>,
    props: { isLoading: boolean; scopeKey?: string; visibleFileIds: readonly string[] },
  ) {
    mockMasterDetail = {
      isListCollapsed: false,
      isMasterDetail: true,
      isOutsideListSelection: false,
      selectFile: jest.fn(),
      selectedFileId: null,
      toggleListCollapsed: jest.fn(),
      ...masterDetail,
    };
    const element = <Probe {...props} />;
    act(() => {
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
    return mockMasterDetail;
  }

  test('preserves an explicit out-of-list selection until the browsing scope changes', () => {
    const selectFile = jest.fn();
    renderProbe(
      { isOutsideListSelection: false, selectFile, selectedFileId: 'folder-a-1' },
      { isLoading: false, scopeKey: 'folder-a', visibleFileIds: ['folder-a-1', 'folder-a-2'] },
    );
    expect(selectFile).not.toHaveBeenCalled();

    // Selecting a cross-folder file via full-library search stays active in the right preview pane.
    renderProbe(
      { isOutsideListSelection: true, selectFile, selectedFileId: 'folder-b-9' },
      { isLoading: false, scopeKey: 'folder-a', visibleFileIds: ['folder-a-1', 'folder-a-2'] },
    );
    expect(selectFile).not.toHaveBeenCalled();

    // Switching browsing scope in the left pane waits for loading to settle, then picks the new scope's first file.
    renderProbe(
      { isOutsideListSelection: true, selectFile, selectedFileId: 'folder-b-9' },
      { isLoading: true, scopeKey: 'folder-c', visibleFileIds: ['folder-a-1', 'folder-a-2'] },
    );
    expect(selectFile).not.toHaveBeenCalled();

    renderProbe(
      { isOutsideListSelection: true, selectFile, selectedFileId: 'folder-b-9' },
      { isLoading: false, scopeKey: 'folder-c', visibleFileIds: ['folder-c-1'] },
    );
    expect(selectFile).toHaveBeenCalledWith('folder-c-1');
  });

  test('auto-selects the first visible file when a normal list selection disappears', () => {
    const selectFile = jest.fn();
    renderProbe(
      { isOutsideListSelection: false, selectFile, selectedFileId: 'deleted-file' },
      { isLoading: false, scopeKey: 'folder-a', visibleFileIds: ['remaining-file'] },
    );
    expect(selectFile).toHaveBeenCalledWith('remaining-file');
  });

  test('clears a stale selection when results are empty unless an out-of-list selection is active in the same scope', () => {
    const selectFile = jest.fn();
    renderProbe(
      { isOutsideListSelection: false, selectFile, selectedFileId: 'folder-a-1' },
      { isLoading: false, scopeKey: 'search:none', visibleFileIds: [] },
    );
    expect(selectFile).toHaveBeenCalledWith(null);

    selectFile.mockClear();
    renderProbe(
      { isOutsideListSelection: true, selectFile, selectedFileId: 'transcript-1' },
      { isLoading: false, scopeKey: 'search:none', visibleFileIds: [] },
    );
    expect(selectFile).not.toHaveBeenCalled();

    renderProbe(
      { isOutsideListSelection: true, selectFile, selectedFileId: 'transcript-1' },
      { isLoading: false, scopeKey: 'folder-empty', visibleFileIds: [] },
    );
    expect(selectFile).toHaveBeenCalledWith(null);
  });
});
