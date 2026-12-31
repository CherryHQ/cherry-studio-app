import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  useConversationWorkspaces,
  WorkspaceRef,
  WorkspaceSummary,
} from '@/frontend/appShell/conversation';

import { REMOTE_MAX_ATTACHMENTS, RemoteComposerMenu } from '../RemoteComposerMenu';

const mockFocus = jest.fn();
const mockCamera = jest.fn();
const mockPhotos = jest.fn();
const mockUpload = jest.fn();
const mockReplaceInput = jest.fn(async (present: () => void) => present());

jest.mock('@cherrystudio/app-icons/icons/camera', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/file-text', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/folder', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/images', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/plus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/sliders-horizontal', () => () => null);

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/conversation/remote', () => ({
  ...jest.requireActual('@/frontend/appShell/conversation/remote/remoteControls'),
  ...jest.requireActual('@/frontend/appShell/conversation/remote/useConfirmRemoteRiskAction'),
}));

jest.mock('@test/cherry-ui/tactile-pressable', () =>
  jest.requireActual('@test/cherry-ui').forward('TactilePressable'),
);

const mockAlertConfirm = jest.fn();

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    ActionList: jest.requireActual('@cherrystudio/ui/components').ActionList,

    Section: jest.requireActual('@cherrystudio/ui/components').Section,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({ children, open, ...props }: { children: ReactNode; open: boolean }) =>
      React.createElement('Sheet', { ...props, open }, open ? children : null),
    Button: ({ children, ...props }: { children: ReactNode }) =>
      React.createElement('Button', props, children),
    Composer: {
      Action: (props: object) => React.createElement('Action', props),
    },
    ContentState: {
      Error: () => null,
      Loading: () => null,
    },
    TactilePressable: jest.requireActual('react-native').Pressable,
    useAlert: () => ({ alert: { confirm: mockAlertConfirm, show: jest.fn() } }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});

jest.mock('@/frontend/components/Composer', () => ({
  useComposerMeta: () => ({ inputRef: { current: { focus: mockFocus } } }),
  useComposerPresentationActions: () => ({ runInputReplacement: mockReplaceInput }),
  useComposerActions: () => ({ addAttachments: jest.fn() }),
  useComposerMediaActions: () => ({ captureCameraPhoto: mockCamera, openPhotoLibrary: mockPhotos }),
  useComposerDocumentPicker: () => mockUpload,
}));

jest.mock('../../components/ChatToolsMenu/components/FilePickerBottomSheet', () => ({
  FilePickerBottomSheet: (props: object) =>
    jest.requireActual('react').createElement('FilePickerSheet', props),
}));

const systemWorkspace: WorkspaceSummary = {
  kind: 'system',
  ref: 'ws-system' as WorkspaceRef,
};
const projectWorkspace: WorkspaceSummary = {
  id: 'ws-project',
  name: 'Project Repo',
  ref: 'ws-project' as WorkspaceRef,
};

function makeWorkspaces(items: WorkspaceSummary[]): ReturnType<typeof useConversationWorkspaces> {
  return {
    fetchNextPage: jest.fn(),
    hasNextPage: false,
    isError: false,
    isFetchingNextPage: false,
    isLoading: false,
    isSuccess: true,
    items,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useConversationWorkspaces>;
}

let renderer: ReactTestRenderer;
const trigger = () => renderer.root.findByProps({ testID: 'composer-menu' }).props;
const toolsSheet = () => renderer.root.findByProps({ testID: 'chat-tools-sheet' }).props;
const workspaceHost = () =>
  renderer.root.find(
    (node) => typeof node.type === 'string' && node.props.testID === 'remote-composer-workspace',
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockReplaceInput.mockImplementation(async (present) => present());
  mockCamera.mockResolvedValue(undefined);
});

afterEach(() => act(() => renderer.unmount()));

async function mount(props: Partial<Parameters<typeof RemoteComposerMenu>[0]> = {}) {
  await act(async () => {
    renderer = create(
      <RemoteComposerMenu
        attachmentsCount={0}
        canChangeWorkspace
        enabled
        onSelectWorkspace={jest.fn()}
        selectedWorkspace={systemWorkspace}
        showWorkspaceRow
        supportsAttachments
        workspaceValue="Default PC workspace"
        workspaces={makeWorkspaces([systemWorkspace, projectWorkspace])}
        {...props}
      />,
    );
  });
}

test('renders media tiles, configures FilePickerBottomSheet without folder creation, and shows workspace value', async () => {
  await mount();
  await act(async () => trigger().onPress());

  expect(renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' })).toBeTruthy();
  expect(renderer.root.findByProps({ accessibilityLabel: 'chat.media.photos' })).toBeTruthy();
  const fileTile = renderer.root.findByProps({ accessibilityLabel: 'chat.media.file' });
  expect(fileTile).toBeTruthy();

  const workspaceRow = renderer.root.findByProps({ testID: 'remote-composer-workspace' });
  expect(workspaceRow.props.value).toBe('Default PC workspace');
  expect(workspaceHost().props.accessibilityRole).toBe('button');

  act(() => fileTile.props.onPress());
  const filePicker = renderer.root.findByType('FilePickerSheet' as never).props;
  expect(filePicker.allowCreateFolder).toBe(false);
  expect(filePicker.maxAttachments).toBe(REMOTE_MAX_ATTACHMENTS);
  expect(filePicker.open).toBe(true);
});

test('omits media tiles when supportsAttachments is false while keeping the workspace row reachable', async () => {
  await mount({ supportsAttachments: false });
  await act(async () => trigger().onPress());

  expect(renderer.root.findAllByProps({ accessibilityLabel: 'chat.media.camera' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'chat.media.photos' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'chat.media.file' })).toHaveLength(0);
  expect(renderer.root.findByProps({ testID: 'remote-composer-workspace' })).toBeTruthy();
});

test('disables media tiles when attachmentsCount reaches REMOTE_MAX_ATTACHMENTS', async () => {
  await mount({ attachmentsCount: REMOTE_MAX_ATTACHMENTS });
  await act(async () => trigger().onPress());

  for (const label of ['chat.media.camera', 'chat.media.photos', 'chat.media.file']) {
    const tile = renderer.root.findByProps({ accessibilityLabel: label });
    expect(tile.props.disabled).toBe(true);
    expect(tile.props.accessibilityState).toEqual({ disabled: true });
  }
});

test('opens RemoteWorkspaceSheet as an overlay, selects a workspace, and returns to the tools menu', async () => {
  const onSelectWorkspace = jest.fn();
  await mount({ onSelectWorkspace });
  await act(async () => trigger().onPress());

  expect(toolsSheet().active).toBe(true);
  act(() => renderer.root.findByProps({ testID: 'remote-composer-workspace' }).props.onPress());

  const workspaceSheet = renderer.root.findByProps({ testID: 'remote-workspace-sheet' });
  expect(workspaceSheet.props.open).toBe(true);
  expect(workspaceSheet.props.presentation).toBe('overlay');
  expect(toolsSheet().active).toBe(false);

  act(() =>
    renderer.root.findByProps({ testID: 'remote-workspace-option-ws-project' }).props.onPress(),
  );

  expect(onSelectWorkspace).toHaveBeenCalledWith(projectWorkspace);
  const closingWorkspaceSheet = renderer.root.findByProps({ testID: 'remote-workspace-sheet' });
  expect(closingWorkspaceSheet.props.open).toBe(false);
  expect(toolsSheet().open).toBe(true);
  expect(toolsSheet().active).toBe(true);
  act(() => closingWorkspaceSheet.props.onClosed());
  expect(renderer.root.findAllByProps({ testID: 'remote-workspace-sheet' })).toHaveLength(0);
});

test('renders the workspace row as read-only when canChangeWorkspace is false', async () => {
  await mount({ canChangeWorkspace: false });
  await act(async () => trigger().onPress());

  const workspaceRow = renderer.root.findByProps({ testID: 'remote-composer-workspace' });
  const host = workspaceHost();
  expect(workspaceRow.props.onPress).toBeUndefined();
  expect(host.props.accessible).toBe(true);
  expect(host.props.accessibilityRole).toBeUndefined();
  expect(host.props.accessibilityLabel).toBe('remoteAgent.workspaceLabel, Default PC workspace');
  expect(renderer.root.findAllByProps({ testID: 'remote-workspace-sheet' })).toHaveLength(0);
});

test('closes the file picker and keeps tools sheet active if supportsAttachments becomes false', async () => {
  await mount();
  await act(async () => trigger().onPress());

  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.file' }).props.onPress());
  expect(renderer.root.findByType('FilePickerSheet' as never).props.open).toBe(true);
  expect(toolsSheet().active).toBe(false);

  await act(async () => {
    renderer.update(
      <RemoteComposerMenu
        attachmentsCount={0}
        canChangeWorkspace
        enabled
        onSelectWorkspace={jest.fn()}
        selectedWorkspace={systemWorkspace}
        showWorkspaceRow
        supportsAttachments={false}
        workspaceValue="Default PC workspace"
        workspaces={makeWorkspaces([systemWorkspace, projectWorkspace])}
      />,
    );
  });

  expect(renderer.root.findAllByType('FilePickerSheet' as never)).toHaveLength(0);
  expect(toolsSheet().open).toBe(true);
  expect(toolsSheet().active).toBe(true);
});

test('keeps an open RemoteWorkspaceSheet mounted as disabled and dismissible if canChangeWorkspace flips false', async () => {
  await mount();
  await act(async () => trigger().onPress());

  act(() => renderer.root.findByProps({ testID: 'remote-composer-workspace' }).props.onPress());
  expect(renderer.root.findByProps({ testID: 'remote-workspace-sheet' }).props.open).toBe(true);
  expect(toolsSheet().active).toBe(false);

  await act(async () => {
    renderer.update(
      <RemoteComposerMenu
        attachmentsCount={0}
        canChangeWorkspace={false}
        enabled
        onSelectWorkspace={jest.fn()}
        selectedWorkspace={systemWorkspace}
        showWorkspaceRow
        supportsAttachments
        workspaceValue="Default PC workspace"
        workspaces={makeWorkspaces([systemWorkspace, projectWorkspace])}
      />,
    );
  });

  const workspaceSheet = renderer.root.findByProps({ testID: 'remote-workspace-sheet' });
  expect(workspaceSheet.props.open).toBe(true);
  expect(
    renderer.root.findByProps({ testID: 'remote-workspace-option-ws-project' }).props.disabled,
  ).toBe(true);

  act(() => workspaceSheet.props.onClose());
  const closingWorkspaceSheet = renderer.root.findByProps({ testID: 'remote-workspace-sheet' });
  expect(closingWorkspaceSheet.props.open).toBe(false);
  expect(toolsSheet().active).toBe(true);
  act(() => closingWorkspaceSheet.props.onClosed());
  expect(renderer.root.findAllByProps({ testID: 'remote-workspace-sheet' })).toHaveLength(0);
});

test('renders ACP session config options and confirms risky selections before invoking callback', async () => {
  const onSelectConfigOption = jest.fn();
  await mount({
    canChangeConfigOptions: true,
    onSelectConfigOption,
    configOptions: [
      {
        configId: 'sandbox',
        name: 'Sandbox',
        type: 'select',
        currentValue: 'workspace',
        options: [
          { value: 'workspace', name: 'Workspace only' },
          { value: 'full', name: 'Full disk', requiresConfirmation: true },
        ],
      },
      {
        configId: 'network',
        name: 'Network',
        type: 'boolean',
        currentValue: false,
      },
    ],
  });
  await act(async () => trigger().onPress());

  // Toggle boolean option directly
  act(() =>
    renderer.root.findByProps({ testID: 'remote-composer-config-network' }).props.onPress(),
  );
  expect(onSelectConfigOption).toHaveBeenCalledWith({ configId: 'network', value: true });

  // Open select option overlay and select risky choice -> requires alert.confirm
  act(() =>
    renderer.root.findByProps({ testID: 'remote-composer-config-sandbox' }).props.onPress(),
  );
  const configSheet = renderer.root.findByProps({ testID: 'remote-config-sheet-sandbox' });
  expect(configSheet.props.open).toBe(true);
  expect(configSheet.props.returnFocusRef).toBeDefined();
  act(() =>
    renderer.root.findByProps({ testID: 'remote-config-option-sandbox-full' }).props.onPress(),
  );
  // Sheet stays mounted with open=false through its exit motion so returnFocusRef runs on onClosed.
  const closingConfigSheet = renderer.root.findByProps({ testID: 'remote-config-sheet-sandbox' });
  expect(closingConfigSheet.props.open).toBe(false);
  expect(closingConfigSheet.props.returnFocusRef).toBeDefined();
  act(() => closingConfigSheet.props.onClosed());
  expect(renderer.root.findAllByProps({ testID: 'remote-config-sheet-sandbox' })).toHaveLength(0);
  expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
  expect(onSelectConfigOption).toHaveBeenCalledTimes(1);
  act(() => mockAlertConfirm.mock.calls[0][0].onConfirm());
  expect(onSelectConfigOption).toHaveBeenLastCalledWith({
    configId: 'sandbox',
    value: 'full',
    confirmedRisk: true,
  });
});
