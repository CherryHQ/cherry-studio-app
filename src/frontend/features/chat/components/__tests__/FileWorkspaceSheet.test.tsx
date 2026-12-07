import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileWorkspaceAddress } from '@/frontend/hooks/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { FileWorkspaceSheet } from '../FileWorkspaceSheet';

type QueryResult = {
  data?: FileFolder | FileFolder[];
  error?: Error;
  isLoading?: boolean;
};

const defaultFolder = {
  id: 'default-folder',
  parentId: null,
  name: 'Default folder',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
} satisfies FileFolder;
const activeFolder = { ...defaultFolder, id: 'active-folder', name: 'Active folder' };
const draftAddress = { workspaceDraftId: 'draft', defaultFolderId: defaultFolder.id };
const mockSetDraftSelection = jest.fn();
const onClose = jest.fn();
let mockQueries: Record<string, QueryResult>;
let renderer: ReactTestRenderer;

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/circle-slash', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/folder', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const { Text } = jest.requireActual('react-native');
  const Placeholder = ({ title }: { title: string }) => <Text>{title}</Text>;
  return {
    BottomSheet: ({ children }: { children: ReactNode }) => children,
    Button: () => null,
    ContentState: { Empty: () => null, Error: Placeholder, Loading: Placeholder },
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@legendapp/list/react-native', () => {
  const { Fragment } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    LegendList: ({
      data,
      extraData,
      keyExtractor,
      renderItem,
      testID,
    }: {
      data: readonly unknown[];
      extraData: unknown;
      keyExtractor: (item: unknown) => string;
      renderItem: (info: { item: unknown; extraData: unknown }) => ReactNode;
      testID: string;
    }) => (
      <View testID={testID}>
        {data.map((item) => (
          <Fragment key={keyExtractor(item)}>{renderItem({ item, extraData })}</Fragment>
        ))}
      </View>
    ),
  };
});
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/FileEntryPreview', () => ({}));
jest.mock('@/frontend/components/FileFolderPicker', () => ({
  useCreateFileFolder: () => ({ isCreating: false, requestCreate: jest.fn() }),
}));
jest.mock('@/frontend/data', () => ({
  useCache: () => [undefined, mockSetDraftSelection],
  useQuery: (path: string) => mockQueries[path] ?? {},
  useMutation: () => ({ isLoading: false, trigger: jest.fn() }),
}));
jest.mock('@/frontend/hooks/agent', () => ({ useAgentSessionStatus: () => ({}) }));
jest.mock('@/frontend/hooks/file', () => ({
  useFileWorkspace: jest.requireActual('@/frontend/hooks/file/useFileWorkspace').useFileWorkspace,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockQueries = { '/files/folders': { data: [activeFolder] } };
});
afterEach(() => act(() => renderer.unmount()));

function mount(address: FileWorkspaceAddress) {
  act(() => {
    renderer = create(
      <FileWorkspaceSheet address={address} onClose={onClose} onOpenPreview={jest.fn()} open />,
    );
  });
}

function findText(text: string) {
  return renderer.root.findAllByType(Text).filter((node) => node.props.children === text);
}

test.each([
  ['pending', { isLoading: true, data: undefined }],
  ['in error', { error: new Error('Default folder lookup failed') }],
])('lets the user unlink while the draft default lookup is %s', async (_state, query) => {
  mockQueries['/files/folders/:id'] = query;

  mount(draftAddress);

  const options = renderer.root.findByProps({ testID: 'file-workspace-options' });
  expect(options.findByProps({ testID: 'file-workspace-option-active-folder' })).toBeDefined();
  expect(findText('library.loading')).toHaveLength(0);
  expect(findText('library.loadFailed')).toHaveLength(0);
  expect(findText('workspace.unavailable')).toHaveLength(0);

  const unlink = options.findByProps({ testID: 'file-workspace-unlink' });
  await act(async () => unlink.props.onPress());

  expect(mockSetDraftSelection).toHaveBeenCalledWith({ folderId: null });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('shows the unavailable notice beside the options for a trashed draft default', () => {
  mockQueries['/files/folders/:id'] = { data: { ...defaultFolder, deletedAt: 1 } };

  mount(draftAddress);

  expect(findText('workspace.unavailable')).toHaveLength(1);
  expect(renderer.root.findByProps({ testID: 'file-workspace-options' })).toBeDefined();
});

test.each([
  ['/files/folders', draftAddress],
  ['/files/workspace', { sessionId: 'session' }],
])('shows loading and error placeholders for %s', (path, address) => {
  mockQueries[path] = { isLoading: true };
  mount(address);

  expect(findText('library.loading')).toHaveLength(1);
  expect(renderer.root.findAllByProps({ testID: 'file-workspace-options' })).toHaveLength(0);

  mockQueries[path] = { error: new Error('Workspace query failed') };
  act(() => {
    renderer.update(
      <FileWorkspaceSheet address={address} onClose={onClose} onOpenPreview={jest.fn()} open />,
    );
  });

  expect(findText('library.loadFailed')).toHaveLength(1);
  expect(renderer.root.findAllByProps({ testID: 'file-workspace-options' })).toHaveLength(0);
});
