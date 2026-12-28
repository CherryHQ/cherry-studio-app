import { createContext, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ResolvedFileEntry } from '@/frontend/hooks/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { FileWorkspaceFolderSheet } from '../FileWorkspaceFolderSheet';

const mockRequestCreate = jest.fn();
const mockOpenFileEntry = jest.fn();
const mockPortalOpenFileEntry = jest.fn();
const mockPreviewAction = createContext(mockOpenFileEntry);
const mockFileEntryPages = jest.fn();
let mockFocused = true;
let mockIsCreating = false;
let mockFolderEntries: ResolvedFileEntry[] = [];

jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/circle-slash', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/folder', () => () => null);
jest.mock('@test/cherry-ui/tactile-pressable', () => ({
  TactilePressable: jest.requireActual('react-native').View,
}));
jest.mock('@test/cherry-ui/selection-indicator', () => ({
  SelectionIndicator: jest.requireActual('react-native').View,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable, Text: RNText } = jest.requireActual('react-native');
  return {
    FileTree: jest.requireActual('@cherrystudio/ui/components').FileTree,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({
      children,
      footer,
      open,
      title,
    }: {
      children: ReactNode;
      footer?: ReactNode;
      open: boolean;
      title?: string;
    }) =>
      open ? (
        <>
          {title ? <RNText>{title}</RNText> : null}
          <mockPreviewAction.Provider value={mockPortalOpenFileEntry}>
            {children}
          </mockPreviewAction.Provider>
          {footer}
        </>
      ) : null,
    Button: ({
      children,
      disabled,
      onPress,
      testID,
    }: {
      children: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
      testID?: string;
    }) => (
      <Pressable disabled={disabled} onPress={onPress} testID={testID}>
        <RNText>{children}</RNText>
      </Pressable>
    ),
    ContentState: {
      Empty: ({ title }: { title: string }) => <RNText>{title}</RNText>,
      Error: ({
        primaryAction,
        title,
      }: {
        primaryAction?: { children: string; onPress: () => void };
        title: string;
      }) => (
        <>
          <RNText>{title}</RNText>
          {primaryAction ? (
            <Pressable onPress={primaryAction.onPress} testID="retry-action">
              <RNText>{primaryAction.children}</RNText>
            </Pressable>
          ) : null}
        </>
      ),
      Loading: ({ title }: { title: string }) => <RNText>{title}</RNText>,
    },
  };
});
jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual('react');
  return {
    LegendList: ({
      data,
      extraData,
      keyExtractor,
      renderItem,
    }: {
      data: readonly unknown[];
      extraData: unknown;
      keyExtractor?: (item: unknown) => string;
      renderItem: (info: { item: unknown; index: number; extraData: unknown }) => ReactNode;
    }) =>
      React.createElement(
        'LegendList',
        null,
        data.map((item, index) =>
          React.createElement(
            React.Fragment,
            { key: keyExtractor ? keyExtractor(item) : index },
            renderItem({ item, index, extraData }),
          ),
        ),
      ),
  };
});
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntryIcon: () => null,
  useOpenFileEntry: () => ({ openFileEntry: jest.requireActual('react').use(mockPreviewAction) }),
}));
jest.mock('@/frontend/hooks/file', () => ({
  useFileEntryPages: (args: unknown) => {
    mockFileEntryPages(args);
    return {
      entries: mockFolderEntries,
      error: null,
      hasNext: false,
      isLoading: false,
      isLoadingMore: false,
      loadNext: jest.fn(),
      refresh: jest.fn(),
    };
  },
}));
jest.mock('../useCreateFileFolder', () => ({
  useCreateFileFolder: () => ({
    isCreating: mockIsCreating,
    requestCreate: mockRequestCreate,
  }),
}));

const rootFolder: FileFolder = {
  id: 'folder-root',
  name: 'Workspace',
  parentId: null,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
};
const childFolder: FileFolder = {
  id: 'folder-child',
  name: 'Reports',
  parentId: rootFolder.id,
  createdAt: 2,
  updatedAt: 2,
  deletedAt: null,
};

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  mockFocused = true;
  mockIsCreating = false;
  mockFolderEntries = [];
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function pressable(testID: string) {
  return renderer!.root
    .findAllByProps({ testID })
    .find((node) => typeof node.props.onPress === 'function');
}

it('expands and collapses nested folders and selects folders or unlink', async () => {
  const onSelect = jest.fn();
  const onClose = jest.fn();

  act(() => {
    renderer = create(
      <FileWorkspaceFolderSheet
        folders={[rootFolder, childFolder]}
        onClose={onClose}
        onSelect={onSelect}
        open
        selectedFolderId={null}
      />,
    );
  });

  expect(pressable('file-workspace-unlink')).toBeDefined();
  expect(pressable(`file-workspace-option-${rootFolder.id}`)).toBeDefined();
  expect(pressable(`file-workspace-option-${childFolder.id}`)).toBeUndefined();

  act(() => pressable(`file-workspace-expand-${rootFolder.id}`)!.props.onPress());
  expect(pressable(`file-workspace-option-${childFolder.id}`)).toBeDefined();
  expect(
    renderer!.root.findAllByProps({ testID: `file-workspace-files-${rootFolder.id}` }).length,
  ).toBeGreaterThan(0);

  act(() => pressable(`file-workspace-expand-${rootFolder.id}`)!.props.onPress());
  expect(pressable(`file-workspace-option-${childFolder.id}`)).toBeUndefined();

  await act(async () => pressable(`file-workspace-option-${rootFolder.id}`)!.props.onPress());
  expect(onSelect).toHaveBeenCalledWith(rootFolder.id);

  await act(async () => pressable('file-workspace-unlink')!.props.onPress());
  expect(onSelect).toHaveBeenCalledWith(null);
});

it('renders unavailable hint, custom notice, error retry, and create folder footer state', () => {
  const onRetry = jest.fn();

  act(() => {
    renderer = create(
      <FileWorkspaceFolderSheet
        error={new Error('Load failed')}
        folders={[]}
        isUnavailable
        notice={<Text testID="custom-notice">Notice</Text>}
        onClose={jest.fn()}
        onRetry={onRetry}
        onSelect={jest.fn()}
        open
        selectedFolderId={null}
      />,
    );
  });

  expect(renderer!.root.findAllByProps({ testID: 'custom-notice' }).length).toBeGreaterThan(0);
  expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toContain(
    'workspace.unavailableHint',
  );
  expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toContain(
    'library.loadFailed',
  );

  act(() => pressable('retry-action')!.props.onPress());
  expect(onRetry).toHaveBeenCalledTimes(1);

  const createBtn = pressable('file-workspace-create-folder')!;
  expect(createBtn.props.disabled).toBe(false);
  act(() => createBtn.props.onPress());
  expect(mockRequestCreate).toHaveBeenCalledTimes(1);

  act(() => {
    renderer!.update(
      <FileWorkspaceFolderSheet
        folders={[]}
        isSaving
        onClose={jest.fn()}
        onSelect={jest.fn()}
        open
        selectedFolderId={null}
      />,
    );
  });
  expect(pressable('file-workspace-create-folder')!.props.disabled).toBe(true);
});

it('uses the owning route for previews across the sheet portal and honors allowFilePreview', () => {
  const onOpenPreview = jest.fn();
  mockOpenFileEntry.mockReturnValue('pane');
  mockFolderEntries = [
    {
      entry: {
        id: 'entry-1',
        filename: 'report.txt',
        mediaType: 'text/plain',
      } as ResolvedFileEntry['entry'],
      uri: 'file:///report.txt',
      previewUri: undefined,
      isPreviewLoading: false,
      libraryFile: { name: 'Report.txt' } as ResolvedFileEntry['libraryFile'],
    },
  ];

  const folders = [rootFolder];
  const onClose = jest.fn();
  const onSelect = jest.fn();
  const renderRoute = (action: typeof mockOpenFileEntry, allowFilePreview = true) => (
    <mockPreviewAction.Provider value={action}>
      <FileWorkspaceFolderSheet
        allowFilePreview={allowFilePreview}
        folders={folders}
        onClose={onClose}
        onOpenPreview={onOpenPreview}
        onSelect={onSelect}
        open
        selectedFolderId={null}
      />
    </mockPreviewAction.Provider>
  );
  const previousAction = jest.fn();
  act(() => {
    renderer = create(renderRoute(previousAction));
  });

  act(() => pressable(`file-workspace-expand-${rootFolder.id}`)!.props.onPress());
  const previewButton = pressable('file-workspace-preview-entry-1');
  expect(previewButton).toBeDefined();
  const listData = () =>
    renderer!.root.findByProps({ testID: 'file-workspace-options' }).props.extraData;
  const previousData = listData();
  act(() => renderer!.update(renderRoute(mockOpenFileEntry)));
  expect(listData()).toBe(previousData);
  act(() => previewButton!.props.onPress());
  expect(previousAction).not.toHaveBeenCalled();
  expect(mockPortalOpenFileEntry).not.toHaveBeenCalled();
  expect(mockOpenFileEntry).toHaveBeenCalledTimes(1);
  expect(onOpenPreview).toHaveBeenCalledTimes(1);

  act(() => renderer!.update(renderRoute(mockOpenFileEntry, false)));

  expect(pressable('file-workspace-preview-entry-1')).toBeUndefined();
  expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toContain(
    'Report.txt',
  );
});

it('keeps unlink available during loading or error when a folder is selected', async () => {
  const onSelect = jest.fn();

  act(() => {
    renderer = create(
      <FileWorkspaceFolderSheet
        error={new Error('Load failed')}
        folders={[]}
        onClose={jest.fn()}
        onSelect={onSelect}
        open
        selectedFolderId={rootFolder.id}
      />,
    );
  });

  expect(pressable('file-workspace-unlink')).toBeDefined();
  await act(async () => pressable('file-workspace-unlink')!.props.onPress());
  expect(onSelect).toHaveBeenCalledWith(null);

  act(() => {
    renderer!.update(
      <FileWorkspaceFolderSheet
        folders={[]}
        isLoading
        onClose={jest.fn()}
        onSelect={onSelect}
        open
        selectedFolderId={rootFolder.id}
      />,
    );
  });
  expect(pressable('file-workspace-unlink')).toBeDefined();

  act(() => {
    renderer!.update(
      <FileWorkspaceFolderSheet
        error={new Error('Load failed')}
        folders={[]}
        onClose={jest.fn()}
        onSelect={onSelect}
        open
        selectedFolderId={null}
      />,
    );
  });
  expect(pressable('file-workspace-unlink')).toBeUndefined();
});

it('caps deep folder indentation so nested rows remain usable on narrow screens', () => {
  const nestedFolders: FileFolder[] = Array.from({ length: 9 }, (_, depth) => ({
    id: `folder-${depth}`,
    name: `Level ${depth}`,
    parentId: depth === 0 ? null : `folder-${depth - 1}`,
    createdAt: depth + 1,
    updatedAt: depth + 1,
    deletedAt: null,
  }));

  act(() => {
    renderer = create(
      <FileWorkspaceFolderSheet
        folders={nestedFolders}
        onClose={jest.fn()}
        onSelect={jest.fn()}
        open
        selectedFolderId={null}
      />,
    );
  });

  for (let depth = 0; depth < 8; depth += 1) {
    act(() => pressable(`file-workspace-expand-folder-${depth}`)!.props.onPress());
  }

  const deepestOption = pressable('file-workspace-option-folder-8')!;
  const rowContainer = renderer!.root
    .findAllByType(View)
    .find(
      (view) =>
        typeof view.props.style?.paddingLeft === 'number' &&
        view.findAllByProps({ testID: 'file-workspace-option-folder-8' }).includes(deepestOption),
    );
  expect(rowContainer?.props.style.paddingLeft).toBe(20 + 4 * 36);
});
