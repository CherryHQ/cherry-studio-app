import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileLibraryList } from '../FileLibraryList';

let mockIsEditing = false;
let mockIsPlaceholderData = false;

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ContentState: {
      Empty: (props: object) => createElement('ContentStateEmpty', props),
      Error: (props: object) => createElement('ContentStateError', props),
    },
    EmptyIllustration: (props: object) => createElement('EmptyIllustration', props),
    FileCollection: {
      Feedback: ({ children }: { children?: ReactNode }) => children,
      List: ({ ListEmptyComponent }: { ListEmptyComponent?: ReactNode }) =>
        ListEmptyComponent ?? null,
      Loading: (props: object) => createElement('FileCollectionLoading', props),
      MenuHost: ({ children }: { children?: ReactNode }) => children,
    },
  };
});

jest.mock('@cherrystudio/ui/utils', () => ({
  useResetScrollOnChange: () => ({ current: null }),
}));

jest.mock('@/frontend/appShell/pane/state', () => ({
  useLibraryMasterDetail: () => null,
}));

jest.mock('@/frontend/components/Selection', () => ({
  useListBottomInset: () => 0,
  usePendingDeletionIds: () => new Set<string>(),
  useRegisterSelectionSource: jest.fn(),
  useSelectionActions: () => ({ toggleId: jest.fn() }),
  useSelectionState: () => ({ isEditing: mockIsEditing, selectedIds: new Set<string>() }),
}));

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ moveToTrash: jest.fn() }),
}));

jest.mock('@/frontend/hooks/file', () => ({
  useAutoSelectMasterFile: jest.fn(),
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    format: { dateFormatter: () => ({ format: () => '2026' }) },
    t: (key: string) => key,
  }),
}));

jest.mock('../../hooks/useFileEntries', () => ({
  useFileEntries: () => ({
    entries: [],
    error: undefined,
    isLoading: false,
    isLoadingMore: false,
    isPlaceholderData: mockIsPlaceholderData,
    loadMore: jest.fn(),
    refresh: jest.fn(),
  }),
}));

jest.mock('../FileLibraryFolderItem', () => ({ FileLibraryFolderItem: () => null }));
jest.mock('../FileLibraryRow', () => ({ FileLibraryRow: () => null }));
jest.mock('../FileLibrarySelectionControls', () => ({ FileLibrarySelectionControls: () => null }));

describe('FileLibraryList empty-state upload actions', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEditing = false;
    mockIsPlaceholderData = false;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('offers file and photo upload actions when empty outside search, sharing, and editing', () => {
    const onUploadFiles = jest.fn(async () => undefined);
    const onUploadPhotos = jest.fn(async () => undefined);

    act(() => {
      renderer = create(
        <FileLibraryList
          filter="all"
          folderId={null}
          getMenuItems={() => []}
          isUploading={false}
          onUploadFiles={onUploadFiles}
          onUploadPhotos={onUploadPhotos}
          openLibraryFile={jest.fn(async () => undefined)}
        />,
      );
    });

    const empty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(empty.props.primaryAction).toMatchObject({
      children: 'library.upload.files',
      disabled: false,
      testID: 'file-library-empty-upload-files',
    });
    expect(empty.props.secondaryAction).toMatchObject({
      children: 'library.upload.photos',
      disabled: false,
      testID: 'file-library-empty-upload-photos',
    });

    act(() => {
      empty.props.primaryAction.onPress();
      empty.props.secondaryAction.onPress();
    });
    expect(onUploadFiles).toHaveBeenCalledTimes(1);
    expect(onUploadPhotos).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(
        <FileLibraryList
          filter="all"
          folderId={null}
          getMenuItems={() => []}
          isUploading
          onUploadFiles={onUploadFiles}
          onUploadPhotos={onUploadPhotos}
          openLibraryFile={jest.fn(async () => undefined)}
        />,
      );
    });
    const busyEmpty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(busyEmpty.props.primaryAction.disabled).toBe(true);
    expect(busyEmpty.props.secondaryAction.disabled).toBe(true);
  });

  it('omits empty-state upload actions for sharing, search, and selection editing', () => {
    const baseProps = {
      folderId: null,
      getMenuItems: () => [],
      onUploadFiles: jest.fn(async () => undefined),
      onUploadPhotos: jest.fn(async () => undefined),
      openLibraryFile: jest.fn(async () => undefined),
    };

    act(() => {
      renderer = create(<FileLibraryList {...baseProps} filter="document" />);
    });
    const documentEmpty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(documentEmpty.props.primaryAction).toMatchObject({
      testID: 'file-library-empty-upload-files',
    });
    expect(documentEmpty.props.secondaryAction).toBeUndefined();

    act(() => {
      renderer!.update(<FileLibraryList {...baseProps} filter="sharing" />);
    });
    const sharingEmpty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(sharingEmpty.props.primaryAction).toBeUndefined();
    expect(sharingEmpty.props.secondaryAction).toBeUndefined();

    act(() => {
      renderer!.update(<FileLibraryList {...baseProps} filter="all" isSearching />);
    });
    const searchEmpty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(searchEmpty.props.primaryAction).toBeUndefined();

    mockIsEditing = true;
    act(() => {
      renderer!.update(<FileLibraryList {...baseProps} filter="all" />);
    });
    const editingEmpty = renderer!.root.findByType('ContentStateEmpty' as never);
    expect(editingEmpty.props.primaryAction).toBeUndefined();
  });

  it('shows the loading skeleton instead of empty upload actions while placeholder data is settling', () => {
    mockIsPlaceholderData = true;
    act(() => {
      renderer = create(
        <FileLibraryList
          filter="image"
          folderId={undefined}
          getMenuItems={() => []}
          onUploadFiles={jest.fn(async () => undefined)}
          onUploadPhotos={jest.fn(async () => undefined)}
          openLibraryFile={jest.fn(async () => undefined)}
        />,
      );
    });
    expect(renderer!.root.findByType('FileCollectionLoading' as never).props.testID).toBe(
      'file-library-skeleton',
    );
    expect(renderer!.root.findAllByType('ContentStateEmpty' as never)).toHaveLength(0);
  });
});
