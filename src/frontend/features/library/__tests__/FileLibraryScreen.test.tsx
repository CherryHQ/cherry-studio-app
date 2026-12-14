import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { FileLibraryScreen } from '../FileLibraryScreen';

const mockUseFocusedBackPress = jest.fn();
const mockUseLocalEdgeBack = jest.fn();
const mockExitEditing = jest.fn();
let mockIsEditing = false;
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

jest.mock('../../../../../packages/ui/src/components/chip', () => ({
  get Chip() {
    return jest.requireMock('@cherrystudio/ui/components').Chip;
  },
}));

jest.mock('../../../../../packages/ui/src/components/menu', () => ({}));
jest.mock('../../../../../packages/ui/src/components/button', () => ({}));
jest.mock(
  '../../../../../packages/ui/src/components/file-preview/components/file-placeholder',
  () => ({}),
);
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
    ContentState: { Error: () => null },
    Tabs: (props: object) => createElement('Tabs', props),
  };
});

jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});

jest.mock('@/frontend/appShell/navigation', () => ({
  resolveHeaderContentInset: (height: number) => height,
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
  useCreateFileFolder: () => ({ isCreating: false, requestCreate: jest.fn() }),
}));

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

describe('FileLibraryScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEditing = false;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('registers Android back press only when browsing nested folders and pops parent folders step by step', () => {
    act(() => {
      renderer = create(<FileLibraryScreen />);
    });

    // Recents mode at root -> back handler disabled.
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(renderer!.root.findByType('RouteHeader' as never).props.onBack).toBeUndefined();

    // Switch to Folders mode (still at root) -> back handler remains disabled.
    act(() => {
      renderer!.root.findByType('Tabs' as never).props.onValueChange('folders');
    });
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), false);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);

    // Enter top-level folder -> Enter child folder -> back pops child -> parent -> root.
    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-root');
    });
    expect(mockUseFocusedBackPress).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), true);
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Work');

    act(() => {
      renderer!.root.findByType('FileLibraryList' as never).props.directory.onOpen('folder-child');
    });
    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe('Specs');

    // Selection editing disables local edge-back so editing exit remains distinct.
    mockIsEditing = true;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });
    expect(mockUseLocalEdgeBack).toHaveBeenLastCalledWith(expect.any(Function), false);
    mockIsEditing = false;
    act(() => {
      renderer!.update(<FileLibraryScreen />);
    });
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
});
