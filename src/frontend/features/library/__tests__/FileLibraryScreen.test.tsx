import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { FileLibraryScreen } from '..';
import type { LibraryUploadProgress } from '../hooks/useUploadLibraryFiles';

const mockUseFocusedBackPress = jest.fn();
const mockUseLocalEdgeBack = jest.fn();
const mockExitEditing = jest.fn();
const mockOpenLibraryFile = jest.fn();
const mockRequestCreate = jest.fn();
const mockUseCreateFileFolder = jest.fn();
const mockUploadFiles = jest.fn(async () => undefined);
const mockUploadPhotos = jest.fn(async () => undefined);
const mockUseUploadLibraryFiles = jest.fn();
let mockIsEditing = false;
let mockIsUploading = false;
let mockUploadProgress: LibraryUploadProgress | null = null;
const mockFolders: FileFolder[] = [
  {
    createdAt: 1,
    deletedAt: null,
    id: 'folder-root',
    name: 'Work',
    parentId: null,
    updatedAt: 1,
  },
  {
    createdAt: 2,
    deletedAt: null,
    id: 'folder-child',
    name: 'Specs',
    parentId: 'folder-root',
    updatedAt: 2,
  },
];

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 56,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));

jest.mock('@test/cherry-ui/chip', () => jest.requireActual('@test/cherry-ui').forward('Chip'));

jest.mock('@test/cherry-ui/menu', () => ({}));
jest.mock('@test/cherry-ui/button', () => ({}));
jest.mock('@test/cherry-ui/file-placeholder', () => ({}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Chip = Object.assign(() => null, {
    Label: ({ children }: { children?: ReactNode }) => children,
    Selectable: (props: { children?: ReactNode }) =>
      createElement('ChipSelectable', props, props.children),
  });
  return {
    FileCollection: jest.requireActual('@cherrystudio/ui/components').FileCollection,

    Chip,
    ContentState: {
      Error: () => null,
      Loading: (props: object) => createElement('ContentStateLoading', props),
    },
  };
});

jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});

jest.mock('@/frontend/appShell/navigation', () => ({
  useFocusedBackPress: (...args: unknown[]) => mockUseFocusedBackPress(...args),
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useLocalEdgeBack: (...args: unknown[]) => mockUseLocalEdgeBack(...args),
}));

jest.mock('@/frontend/components/FileFolderBreadcrumbs', () => ({
  FileFolderBreadcrumbs: () => null,
  fileFolderAncestors: (folderId: string, byId: Map<string, FileFolder>) => {
    const chain: FileFolder[] = [];
    let current = byId.get(folderId);
    while (current) {
      chain.unshift(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return chain;
  },
}));

jest.mock('@/frontend/components/FileFolderPicker', () => ({
  FileFolderPicker: () => null,
  useCreateFileFolder: (parentId: string | null) => {
    mockUseCreateFileFolder(parentId);
    return { isCreating: false, requestCreate: mockRequestCreate };
  },
}));

jest.mock('@/frontend/components/InlineSearch', () => {
  const { createElement } = jest.requireActual('react');
  return {
    InlineSearch: (props: object) => createElement('InlineSearch', props),
  };
});

jest.mock('@/frontend/components/Selection', () => ({
  SelectionProvider: ({ children }: { children?: ReactNode }) => children,
  useSelectionActions: () => ({ enterEditing: jest.fn(), exitEditing: mockExitEditing }),
  useSelectionState: () => ({ isEditing: mockIsEditing, selectedIds: new Set<string>() }),
}));

jest.mock('@/frontend/data/hooks', () => ({
  useQuery: () => ({ data: mockFolders, error: null, refetch: jest.fn() }),
}));

jest.mock('../components/AudioTranscriptionSheet', () => ({
  AudioTranscriptionSheet: () => null,
}));

jest.mock('../components/FileLibraryList', () => {
  const { createElement } = jest.requireActual('react');
  return {
    FileLibraryList: (props: object) => createElement('FileLibraryList', props),
  };
});

jest.mock('../hooks/useAudioTranscription', () => ({
  useAudioTranscription: () => ({ close: jest.fn(), start: jest.fn(), state: null }),
}));

jest.mock('../hooks/useFileLibraryItemActions', () => ({
  useFileLibraryItemActions: () => ({
    closeMove: jest.fn(),
    getMenuItems: jest.fn(() => []),
    isPending: false,
    move: jest.fn(),
    moving: null,
  }),
}));

jest.mock('../hooks/useOpenLibraryFile', () => ({
  useOpenLibraryFile: () => mockOpenLibraryFile,
}));

jest.mock('../hooks/useUploadLibraryFiles', () => ({
  useUploadLibraryFiles: (targetFolderId: string | null) => {
    mockUseUploadLibraryFiles(targetFolderId);
    return {
      isUploading: mockIsUploading,
      progress: mockUploadProgress,
      uploadFiles: mockUploadFiles,
      uploadPhotos: mockUploadPhotos,
    };
  },
}));

type MenuActionItem = {
  disabled?: boolean;
  group?: string;
  id: string;
  label: string;
  onPress: () => void;
};

type HeaderMenuAction = {
  items: MenuActionItem[];
  key: string;
  testID?: string;
};

function getMoreMenuItems(renderer: ReactTestRenderer): MenuActionItem[] {
  const rightActions = renderer.root.findByType('RouteHeader' as never).props
    .rightActions as HeaderMenuAction[];
  return rightActions[0].items;
}

describe('FileLibraryScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEditing = false;
    mockIsUploading = false;
    mockUploadProgress = null;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.useRealTimers();
  });

  it('opens directly in directory browsing and pops nested folders step by step on back', () => {
    act(() => {
      renderer = create(<FileLibraryScreen />);
    });

    // Directory root -> folders are visible and local back is disabled.
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(renderer!.root.findByType('RouteHeader' as never).props.onBack).toBeUndefined();
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      directory: { folders: [mockFolders[0]], onOpen: expect.any(Function) },
      folderId: null,
      folderPaths: undefined,
    });
    expect(mockUseCreateFileFolder).toHaveBeenLastCalledWith(null);
    expect(mockUseUploadLibraryFiles).toHaveBeenLastCalledWith(null);

    // Enter top-level folder -> Enter child folder -> back pops child -> parent -> root.
    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-root');
    });
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Work');
    expect(mockUseCreateFileFolder).toHaveBeenLastCalledWith('folder-root');
    expect(mockUseUploadLibraryFiles).toHaveBeenLastCalledWith('folder-root');

    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-child');
    });
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Specs');
    expect(mockUseUploadLibraryFiles).toHaveBeenLastCalledWith('folder-child');

    // Selection editing disables local back handlers so editing exit remains distinct.
    mockIsEditing = true;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
    mockIsEditing = false;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), true);

    const popChild = mockUseFocusedBackPress.mock.calls.at(-1)?.[0] as () => void;
    act(() => {
      popChild();
    });
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Work');
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), true);

    const popParent = mockUseFocusedBackPress.mock.calls.at(-1)?.[0] as () => void;
    act(() => {
      popParent();
    });
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('library.title');
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
  });

  it('spans the whole library for root kind filters while keeping subfolder filters folder-scoped', () => {
    act(() => {
      renderer = create(<FileLibraryScreen />);
    });

    const selectFilter = (value: 'all' | 'image' | 'document' | 'sharing') => {
      const chip = renderer!.root
        .findAllByType('ChipSelectable' as never)
        .find((node) => node.props.testID === `file-library-filter-${value}`);
      expect(chip).toBeDefined();
      act(() => {
        chip!.props.onSelectedChange(true);
      });
    };

    // At root, selecting a non-"all" filter switches to cross-library scope and hides folders.
    selectFilter('image');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      directory: undefined,
      filter: 'image',
      folderId: undefined,
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props.folderPaths).toBeInstanceOf(
      Map,
    );
    expect(getMoreMenuItems(renderer!).map((item) => item.id)).toEqual([
      'library-upload-files',
      'library-upload-photos',
      'library-select',
      'library-trash',
    ]);

    // Switching back to "all" restores root directory browsing and "New folder".
    selectFilter('all');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      directory: { folders: [mockFolders[0]], onOpen: expect.any(Function) },
      filter: 'all',
      folderId: null,
      folderPaths: undefined,
    });
    expect(getMoreMenuItems(renderer!).map((item) => item.id)).toContain('library-new-folder');

    // Inside a folder, kind filters stay scoped to that folder and retain subfolders.
    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-root');
    });
    selectFilter('document');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      directory: { folders: [mockFolders[1]], onOpen: expect.any(Function) },
      filter: 'document',
      folderId: 'folder-root',
      folderPaths: undefined,
    });
    expect(getMoreMenuItems(renderer!).map((item) => item.id)).toContain('library-new-folder');
  });

  it('exposes file and photo uploads in the more menu, disables them while busy, and shows upload progress', () => {
    act(() => {
      renderer = create(<FileLibraryScreen />);
    });

    const rightActions = renderer!.root.findByType('RouteHeader' as never).props
      .rightActions as HeaderMenuAction[];
    expect(rightActions.map((action) => action.key)).toEqual(['library-actions']);
    expect(rightActions[0].testID).toBe('file-library-actions');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      isUploading: false,
      onUploadFiles: mockUploadFiles,
      onUploadPhotos: mockUploadPhotos,
      openLibraryFile: mockOpenLibraryFile,
    });

    const items = getMoreMenuItems(renderer!);
    expect(items.map((item) => item.id)).toEqual([
      'library-upload-files',
      'library-upload-photos',
      'library-new-folder',
      'library-select',
      'library-trash',
    ]);

    act(() => {
      items.find((item) => item.id === 'library-upload-files')!.onPress();
      items.find((item) => item.id === 'library-upload-photos')!.onPress();
    });
    expect(mockUploadFiles).toHaveBeenCalledTimes(1);
    expect(mockUploadPhotos).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByType('ContentStateLoading' as never)).toHaveLength(0);

    mockIsUploading = true;
    mockUploadProgress = { completed: 1, total: 3 };
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });

    const busyItems = getMoreMenuItems(renderer!);
    expect(busyItems.find((item) => item.id === 'library-upload-files')?.disabled).toBe(true);
    expect(busyItems.find((item) => item.id === 'library-upload-photos')?.disabled).toBe(true);
    expect(renderer!.root.findByType('ContentStateLoading' as never).props).toMatchObject({
      layout: 'row',
      testID: 'file-library-upload-progress',
      title: 'library.upload.progress',
    });
  });

  it('renders in-page search instead of a header button, debounces queries, and clears on back or clear', () => {
    jest.useFakeTimers();
    act(() => {
      renderer = create(<FileLibraryScreen />);
    });

    const searchInput = () => renderer!.root.findByType('InlineSearch' as never);
    expect(searchInput().props).toMatchObject({
      layout: 'embedded',
      maxLength: 255,
      placeholder: 'library.search',
      testID: 'file-library-search',
      value: '',
    });

    // Enter a nested folder first so we verify full-library search supersedes folder scope
    // and clearing restores it cleanly.
    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-root');
    });
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Work');

    mockExitEditing.mockClear();
    act(() => {
      searchInput().props.onChangeText('report');
    });
    expect(mockExitEditing).not.toHaveBeenCalled();
    const searchBack = renderer!.root.findByType('RouteHeader' as never).props.onBack;
    expect(searchBack).toEqual(expect.any(Function));
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('library.title');
    expect(mockUseUploadLibraryFiles).toHaveBeenLastCalledWith(null);
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      directory: undefined,
      folderId: undefined,
      isSearching: true,
      isSearchPending: true,
      searchQuery: '',
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props.folderPaths).toBeInstanceOf(
      Map,
    );
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(searchBack, true);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(searchBack, true);

    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      isSearchPending: false,
      searchQuery: 'report',
    });

    // Updating query while results are shown marks the search pending until the new query settles.
    act(() => {
      searchInput().props.onChangeText('budget');
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      isSearching: true,
      isSearchPending: true,
      searchQuery: '',
    });
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      isSearchPending: false,
      searchQuery: 'budget',
    });

    // Editing mode unmounts InlineSearch and disables local back handlers.
    mockIsEditing = true;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });
    expect(renderer!.root.findAllByType('InlineSearch' as never)).toHaveLength(0);
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
    mockIsEditing = false;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });

    // Local back clears the search before popping the folder stack.
    const backHandler = mockUseFocusedBackPress.mock.calls.at(-1)?.[0] as () => void;
    act(() => {
      backHandler();
    });
    expect(searchInput().props.value).toBe('');
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Work');
    expect(mockUseUploadLibraryFiles).toHaveBeenLastCalledWith('folder-root');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      folderId: 'folder-root',
      isSearching: false,
      isSearchPending: false,
      searchQuery: '',
    });

    // Submitting flushes immediately without waiting for debounce, and clearing via onChangeText('') resets.
    act(() => {
      searchInput().props.onSubmit('quarter');
    });
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      isSearching: true,
      isSearchPending: false,
      searchQuery: 'quarter',
    });

    act(() => {
      searchInput().props.onChangeText('');
    });
    expect(searchInput().props.value).toBe('');
    expect(renderer!.root.findByType('FileLibraryList' as never).props).toMatchObject({
      folderId: 'folder-root',
      isSearching: false,
      isSearchPending: false,
      searchQuery: '',
    });
  });
});
