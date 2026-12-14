import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileWorkspaceAddress } from '@/frontend/hooks/file';

import { FileWorkspaceSheet } from '../FileWorkspaceSheet';

const mockSelect = jest.fn();
const mockRefetchDetail = jest.fn();
const mockFileWorkspace = jest.fn();

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));
jest.mock('../../../../../../packages/ui/src/components/tactile-pressable', () => ({
  TactilePressable: jest.requireActual('react-native').View,
}));
jest.mock('../../../../../../packages/ui/src/components/selection-indicator', () => ({
  SelectionIndicator: jest.requireActual('react-native').View,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  FileTree: jest.requireActual('@cherrystudio/ui/components').FileTree,

  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BottomSheet: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => [
    children,
    footer,
  ],
  Button: (props: object) => jest.requireActual('react').createElement('Button', props),
  ContentState: {
    Empty: () => null,
    Error: ({ title }: { title: string }) => title,
    Loading: ({ title }: { title: string }) => title,
  },
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('@legendapp/list/react-native', () => ({
  LegendList: ({
    data,
    extraData,
    renderItem,
  }: {
    data: { kind: string }[];
    extraData: unknown;
    renderItem: (input: { item: { kind: string }; extraData: unknown }) => ReactNode;
  }) => renderItem({ item: data[0]!, extraData }),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({}));
jest.mock('@/frontend/components/FileFolderPicker/useCreateFileFolder', () => ({
  useCreateFileFolder: () => ({}),
}));
jest.mock('@/frontend/hooks/agent', () => ({}));
jest.mock('@/frontend/hooks/file', () => ({ useFileWorkspace: () => mockFileWorkspace() }));

let renderer: ReactTestRenderer | undefined;
const onClose = jest.fn();

function show(address: FileWorkspaceAddress) {
  act(() => {
    renderer = create(
      <FileWorkspaceSheet address={address} onClose={onClose} onOpenPreview={jest.fn()} open />,
    );
  });
}

afterEach(() => {
  act(() => renderer?.unmount());
  jest.clearAllMocks();
});

it('allows selecting None and retrying the default when only the detail lookup failed', async () => {
  mockFileWorkspace.mockReturnValue({
    folderId: 'inherited-folder',
    availableFolders: [{ id: 'inherited-folder', name: 'Reports', parentId: null }],
    folders: { data: [{ id: 'inherited-folder' }], isLoading: false },
    defaultFolderError: new Error('Lookup failed'),
    refetchDefaultFolder: mockRefetchDetail,
    select: mockSelect,
  });
  show({ workspaceDraftId: 'draft-1', defaultFolderId: 'inherited-folder' });
  const retry = renderer!.root
    .findAllByType('Button' as never)
    .find((node) => node.props.children === 'common.retry');
  expect(retry).toBeDefined();
  act(() => retry!.props.onPress());
  expect(mockRefetchDetail).toHaveBeenCalledTimes(1);

  const none = renderer!.root
    .findAllByProps({ testID: 'file-workspace-unlink' })
    .find((node) => node.props.onPress);
  await act(async () => none!.props.onPress());
  expect(mockSelect).toHaveBeenCalledWith(null);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('shows a fallback when the selected folder is gone from the loaded active list', () => {
  mockFileWorkspace.mockReturnValue({
    folderId: 'missing',
    availableFolders: [],
    folders: { data: [], isLoading: false },
  });
  show({ workspaceDraftId: 'draft-2', defaultFolderId: 'missing' });
  expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toContain(
    'workspace.unavailableHint',
  );
});
