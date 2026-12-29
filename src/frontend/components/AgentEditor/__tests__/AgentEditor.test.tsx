import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import type { ReactNode } from 'react';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LoginRoute } from '@/frontend/appShell/account';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import type { SshProfile } from '@/shared/data/types/ssh';

import { AgentEditor } from '..';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockSetAgentAvatar = jest.fn();
const mockUpdateAgent = jest.fn();
const mockImageCapabilities = [MODEL_CAPABILITY.IMAGE_GENERATION];
let mockImageAgent = false;
const mockToast = { show: jest.fn() };
const mockTranslate = (key: string) => key;
let mockPathname: string;
let mockFocused: boolean;
let mockLoginParams: { returnTo: string; cancelTo: string };
let mockDefaultSshProfileId: string | null;
let mockDefaultFolderId: string | null;
const mockFolderQuery = jest.fn();
const mockWorkspaceFolders = jest.fn();
let mockSshProfiles: {
  data?: Pick<SshProfile, 'id' | 'name' | 'fingerprint' | 'isEnabled'>[];
  isLoading: boolean;
};

let mockMemoryEnabled = true;
let mockMemoryEntryCount = 3;
const mockCloudState: CloudState = {
  phase: 'signed_out',
  guestCatalog: 'ready',
  account: null,
  plans: null,
  isRefreshing: false,
  models: [
    CloudModelSchema.parse({
      id: 'paid',
      display_name: 'Paid CherryAI',
      available_features: ['chat'],
    }),
  ],
};
const mockAccountState = { isSignedIn: false, isEnterprise: false, isRestoringSession: false };
const mockCloud = { getState: () => mockCloudState, refresh: jest.fn(async () => undefined) };
const mockPickerProviders = [{ id: CLOUD_PROVIDER_ID }];

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => mockLoginParams,
  useNavigation: () => ({ isFocused: () => !mockFocused }),
  usePathname: () => mockPathname,
  usePreventRemove: () => () => {},
  useRouter: () => ({ dismissTo: mockDismissTo, push: mockPush }),
}));
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@cherrystudio/ui/utils', () => ({ cn: (...classes: string[]) => classes.join(' ') }));
jest.mock('@test/cherry-ui/input', () => jest.requireActual('@test/cherry-ui').forward('Input'));

jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable, Text, TextInput } = jest.requireActual('react-native');
  const childrenOnly = ({ children }: { children: ReactNode }) => children;
  return {
    RecoveryNotice: jest.requireActual('@cherrystudio/ui/components').RecoveryNotice,

    Profile: jest.requireActual('@cherrystudio/ui/components').Profile,
    LongText: jest.requireActual('@cherrystudio/ui/components').LongText,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    EmptyIllustration: () => null,

    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
    useSearchablePickerSheet: jest.requireActual('@cherrystudio/ui/components')
      .useSearchablePickerSheet,

    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({ children, open }: { children: ReactNode; open: boolean }) =>
      open ? children : null,
    Button: () => null,
    Input: TextInput,
    OptionPickerBottomSheet: ({
      onValueChange,
      open,
      options,
    }: {
      onValueChange: (value: string) => void;
      open: boolean;
      options: { value: string; label?: string }[];
    }) =>
      open
        ? options.map(({ value, label }) => (
            <Pressable key={value} testID={value} onPress={() => onValueChange(value)}>
              <Text>{label}</Text>
            </Pressable>
          ))
        : null,
    SearchField: () => null,
    TactilePressable: Pressable,
    Section: Object.assign(childrenOnly, {
      Header: childrenOnly,
      Item: ({
        label,
        onPress,
        testID,
        trailing,
      }: {
        label?: ReactNode;
        onPress?: () => void;
        testID?: string;
        trailing?: ReactNode;
      }) => (
        <Pressable onPress={onPress} testID={testID}>
          <Text>{label}</Text>
          {trailing}
        </Pressable>
      ),
      SwitchItem: ({
        label,
        onValueChange,
        testID,
        value,
      }: {
        label: string;
        onValueChange: (next: boolean) => void;
        testID?: string;
        value: boolean;
      }) => (
        <Pressable
          accessibilityState={{ checked: value }}
          onPress={() => onValueChange(!value)}
          testID={testID}
        >
          <Text>{label}</Text>
        </Pressable>
      ),
      Value: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
      SelectItem: ({
        label,
        onPress,
        value,
      }: {
        label: string;
        onPress: () => void;
        value?: ReactNode;
      }) => (
        <Pressable testID={label} onPress={onPress}>
          <Text>{value}</Text>
        </Pressable>
      ),
    }),
    useAlert: () => ({ alert: { show: jest.fn() } }),
    useToast: () => ({ toast: mockToast }),
  };
});
jest.mock('@/frontend/appShell/header/RouteHeader', () => ({ RouteHeader: () => null }));
jest.mock('@/frontend/appShell/navigation', () => ({ useOpenProviderSetup: () => jest.fn() }));
jest.mock('@/frontend/appShell/navigation/chat', () => ({}));
jest.mock('@/frontend/hooks/ssh', () => ({
  formatSshTarget: () => '',
  useSshProfiles: () => mockSshProfiles,
}));
jest.mock('@/frontend/appShell/account', () => ({
  accountSignInHref: jest.requireActual('@/frontend/appShell/account/accountRoute')
    .accountSignInHref,
  LoginRoute: jest.requireActual('@/frontend/appShell/account/LoginRoute').LoginRoute,
  useAccount: jest.requireMock('@/frontend/appShell/account/useAccount').useAccount,
}));
jest.mock('@/frontend/appShell/account/useAccount', () => ({
  useAccount: () => ({ state: mockAccountState, account: { getState: () => mockAccountState } }),
}));
jest.mock('@/frontend/appShell/account/useAccountErrorReporter', () => ({
  useAccountErrorReporter: () => jest.fn(),
}));
jest.mock('@/frontend/appShell/account/accountNavigation', () => ({
  clearCloudModelTap: jest.fn(),
}));
jest.mock('@/frontend/appShell/account/LoginScreen', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    LoginScreen: ({ onLeave, onSignedIn }: { onLeave: () => void; onSignedIn: () => void }) => (
      <>
        <Pressable testID="cancel-login" onPress={onLeave} />
        <Pressable testID="complete-login" onPress={onSignedIn} />
      </>
    ),
  };
});
jest.mock('@/frontend/appShell/cloud', () => ({
  toCloudModelPreview: jest.requireActual('@/frontend/appShell/cloud/cloudModelPreview')
    .toCloudModelPreview,
  useCloudModelBrowser: jest.requireActual('@/frontend/appShell/cloud/useCloudModelBrowser')
    .useCloudModelBrowser,
  useReturnedCloudModel: () => {},
}));
jest.mock('@/frontend/appShell/cloud/useCloudModelActivation', () => ({
  useCloudModelActivation: () => jest.fn(),
}));
jest.mock('@/frontend/components/Avatar', () => {
  const { Pressable, View } = jest.requireActual('react-native');
  return {
    AgentAvatar: () => null,
    AgentAvatarButton: Pressable,
    AgentAvatarPickerSheet: ({
      onSelectAvatar,
      open,
    }: {
      onSelectAvatar: (avatar: string) => void;
      open: boolean;
    }) =>
      open ? (
        <View>
          <Pressable
            testID="pick-cherry-whale-cobalt"
            onPress={() => onSelectAvatar('cherry-ip:whale:cobalt')}
          />
          <Pressable testID="pick-emoji-rocket" onPress={() => onSelectAvatar('🚀')} />
        </View>
      ) : null,
    AvatarImagePicker: () => null,
  };
});
jest.mock('@/frontend/components/ModelRegistry', () => ({
  ModelRegistryGate: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/frontend/components/FileFolderPicker', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    FileWorkspaceFolderSheet: ({
      allowFilePreview = true,
      folders,
      isUnavailable,
      onSelect,
      open,
      selectedFolderId,
      title,
    }: {
      allowFilePreview?: boolean;
      folders: { id: string; name: string }[];
      isUnavailable?: boolean;
      onSelect: (folderId: string | null) => void;
      open: boolean;
      selectedFolderId: string | null;
      title?: string;
    }) =>
      open ? (
        <>
          <Text testID="workspace-sheet-meta">{`${title ?? ''}:${selectedFolderId ?? 'null'}:${String(allowFilePreview)}`}</Text>
          {isUnavailable ? <Text>workspace.unavailableHint</Text> : null}
          <Pressable testID="file-workspace-unlink" onPress={() => onSelect(null)}>
            <Text>workspace.none</Text>
          </Pressable>
          {folders.map((folder) => (
            <Pressable key={folder.id} testID={folder.id} onPress={() => onSelect(folder.id)}>
              <Text>{folder.name}</Text>
            </Pressable>
          ))}
        </>
      ) : null,
  };
});
jest.mock('@/frontend/components/ModelPicker', () => ({
  ModelPickerIcon: () => null,
  ModelPickerDrawer: jest.requireActual(
    '@/frontend/components/ModelPicker/components/ModelPickerDrawer',
  ).ModelPickerDrawer,
  useModelPickerData: jest.requireMock('@/frontend/components/ModelPicker/hooks/useModelPickerData')
    .useModelPickerData,
}));
jest.mock('@/frontend/components/ModelPicker/hooks/useModelPickerData', () => ({
  useModelPickerData: () => ({
    cloudState: mockCloudState,
    getModelItem: (id: string) =>
      mockImageAgent && id === 'local::image'
        ? {
            model: { id, name: 'Image', capabilities: mockImageCapabilities },
            provider: { id: 'local' },
            modelId: id,
          }
        : undefined,
    groups: [],
    hasLoadedCatalog: true,
    isLoading: false,
    modelItems: [],
    providers: mockPickerProviders,
  }),
}));
jest.mock('@/frontend/components/ModelPicker/components/ModelPickerList', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    ModelPickerList: ({
      listItems,
      onPressRow,
    }: {
      listItems: { key: string; type: string; name: string; disabled?: boolean }[];
      onPressRow: (key: string) => void;
    }) =>
      listItems
        .filter((item) => item.type === 'model')
        .map(({ key, name, disabled }) => (
          <Pressable key={key} testID={name} disabled={disabled} onPress={() => onPressRow(key)} />
        )),
  };
});
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [null],
  useQuery: (path: string, options: { enabled: boolean; params?: { id: string } }) =>
    options.enabled
      ? path === '/files/folders'
        ? mockWorkspaceFolders()
        : mockFolderQuery(options.params?.id)
      : { isLoading: false },
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (id?: string) => ({
    agent: id
      ? {
          id,
          name: 'Existing Agent',
          model: mockImageAgent ? 'local::image' : null,
          memoryEnabled: mockMemoryEnabled,
          defaultSshProfileId: mockDefaultSshProfileId,
          defaultWorkspaceFolderId: mockDefaultFolderId,
        }
      : undefined,
  }),
  useAgentMemorySummary: () => ({
    summary: { agentId: 'agent-1', enabled: mockMemoryEnabled, entryCount: mockMemoryEntryCount },
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
  useAgentMutations: () => ({
    setAgentAvatar: mockSetAgentAvatar,
    updateAgent: mockUpdateAgent,
  }),
  useHasReplyingAgentSessions: () => () => false,
  useAgentToolBindingMutations: () => ({}),
  useAgentToolBindingsApi: () => ({ bindings: [] }),
}));
jest.mock('@/frontend/hooks/mcp/useMcpServers', () => ({
  useMcpServersApi: () => ({ servers: [] }),
}));
jest.mock('@/frontend/hooks/skill', () => ({
  useAgentSkillsApi: () => ({ skills: [] }),
  useSkillMutations: () => ({}),
}));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ state: mockCloudState, cloud: mockCloud }),
}));
jest.mock('../components/AgentToolsSection', () => ({ AgentToolsSection: () => null }));
jest.mock('../components/AgentSkillsSection', () => ({ AgentSkillsSection: () => null }));
jest.mock('@/frontend/components/AgentMemoryManager', () => ({
  AgentMemoryManager: () => null,
}));
let renderer: ReactTestRenderer;
beforeEach(() => {
  mockSetAgentAvatar.mockReset().mockResolvedValue(undefined);
  mockUpdateAgent.mockReset().mockResolvedValue(undefined);
  mockDefaultSshProfileId = null;
  mockMemoryEnabled = true;
  mockMemoryEntryCount = 3;
  mockSshProfiles = { data: [], isLoading: false };
});
afterEach(() => act(() => renderer?.unmount()));

const agentTemplate = {
  content: {
    id: 'researcher',
    name: 'Researcher',
    description: '',
    emoji: '🔎',
    group: [],
    prompt: 'Research the question.',
    categories: [],
  },
  language: 'en',
};

test.each([
  { pathname: '/agents/new', agentId: undefined, action: 'complete-login' },
  { pathname: '/agents/new', agentId: undefined, action: 'cancel-login' },
  { pathname: '/agents/agent-1/edit', agentId: 'agent-1', action: 'complete-login' },
  { pathname: '/agents/agent-1/edit', agentId: 'agent-1', action: 'cancel-login' },
  {
    pathname: '/',
    agentId: 'agent-1',
    action: 'complete-login',
    loginReturnTo: '/?sessionId=session-1',
    returnTo: '/?sessionId=session-1',
  },
  {
    pathname: '/agents/new',
    agentId: undefined,
    action: 'cancel-login',
    template: agentTemplate,
    returnTo: '/agents/new?startChat=true&templateId=researcher&templateLanguage=en',
  },
])(
  'keeps the $pathname draft through $action from a CherryAI offer',
  ({ pathname, agentId, action, loginReturnTo, template, returnTo = pathname }) => {
    jest.clearAllMocks();
    mockPathname = pathname;
    mockFocused = true;
    const editorWithLogin = (showLogin: boolean) => (
      <>
        <AgentEditor agentId={agentId} loginReturnTo={loginReturnTo} template={template} />
        {showLogin ? <LoginRoute /> : null}
      </>
    );
    act(() => {
      renderer = create(editorWithLogin(false));
    });
    const input = () =>
      renderer.root
        .findAllByType(TextInput)
        .find((node) => node.props.accessibilityLabel === 'agent.form.name')!;
    const press = (id: string) => {
      const button = renderer.root
        .findAllByProps({ testID: id })
        .find((node) => typeof node.props.onPress === 'function');
      expect(button).toBeDefined();
      act(() => button!.props.onPress());
    };
    act(() => input().props.onChangeText('Unsaved draft'));
    press('agent.form.model');
    press('Paid CherryAI');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/login',
      params: { returnTo, cancelTo: returnTo },
    });

    mockLoginParams = mockPush.mock.calls[0][0].params;
    mockPathname = '/login';
    mockFocused = false;
    act(() => renderer.update(editorWithLogin(true)));
    press(action);
    expect(mockDismissTo).toHaveBeenCalledWith(returnTo);

    mockPathname = pathname;
    mockFocused = true;
    act(() => renderer.update(editorWithLogin(false)));
    expect(input().props.value).toBe('Unsaved draft');
  },
);

describe('default SSH profile', () => {
  const profile = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Router',
    fingerprint: 'SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDE12',
    isEnabled: true,
  };
  const replacement = {
    ...profile,
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Server',
  };
  const editor = <AgentEditor agentId="agent-1" />;
  const row = () =>
    renderer.root
      .findAllByProps({ testID: 'agent.form.defaultSsh' })
      .find((node) => typeof node.props.onPress === 'function')!;
  const value = () => row().findByType(Text).props.children;
  const refresh = () => act(() => renderer.update(<AgentEditor agentId="agent-1" />));

  beforeEach(() => {
    mockPathname = '/agents/agent-1/edit';
    mockFocused = true;
    mockDefaultSshProfileId = profile.id;
    mockSshProfiles.data = [profile, replacement];
  });

  test.each([
    ['disabled', { ...profile, isEnabled: false }],
    ['untrusted', { ...profile, fingerprint: null }],
  ] as const)('treats a %s SSH profile as unavailable', (_, unavailable) => {
    mockSshProfiles.data = [unavailable];
    act(() => {
      renderer = create(editor);
    });
    expect(value()).toBe('agent.form.defaultSshUnavailable');
  });

  test('shows loading while the configured profile is being fetched', () => {
    mockSshProfiles = { isLoading: true };
    act(() => {
      renderer = create(editor);
    });
    expect(value()).toBe('ssh.loading');

    mockSshProfiles = { isLoading: false, data: [profile] };
    refresh();
    expect(value()).toBe(profile.name);
  });

  test('keeps the selected SSH profile after saving while the Agent still has no default', async () => {
    mockDefaultSshProfileId = null;
    const save = Promise.withResolvers<void>();
    mockUpdateAgent.mockReturnValueOnce(save.promise);
    act(() => {
      renderer = create(editor);
    });
    expect(value()).toBe('agent.form.defaultSshNone');

    act(() => row().props.onPress());
    act(() => renderer.root.findAllByProps({ testID: profile.id })[0]!.props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledWith('agent-1', { defaultSshProfileId: profile.id });
    expect(value()).toBe(profile.name);

    await act(async () => save.resolve());
    expect(value()).toBe(profile.name);
  });

  test('reflects an external clear without writing back to the Agent', () => {
    act(() => {
      renderer = create(editor);
    });
    expect(value()).toBe(profile.name);

    mockDefaultSshProfileId = null;
    refresh();
    expect(value()).toBe('agent.form.defaultSshNone');
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  test('keeps a local selection through an external clear while its save is in flight or failed', async () => {
    const save = Promise.withResolvers<void>();
    mockUpdateAgent.mockReturnValueOnce(save.promise);
    act(() => {
      renderer = create(editor);
    });
    act(() => row().props.onPress());
    act(() => renderer.root.findAllByProps({ testID: replacement.id })[0]!.props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledWith('agent-1', {
      defaultSshProfileId: replacement.id,
    });

    mockDefaultSshProfileId = null;
    refresh();
    expect(value()).toBe(replacement.name);

    await act(async () => save.reject(new Error('Save failed')));
    expect(value()).toBe(replacement.name);
  });
});

describe('default workspace folder', () => {
  const root = { id: 'folder-root', name: 'Workspace', parentId: null, deletedAt: null };
  const child = { id: 'folder-child', name: 'Reports', parentId: root.id, deletedAt: null };
  const renderEditor = () =>
    act(() => {
      const editor = <AgentEditor agentId="agent-1" />;
      if (mounted) renderer.update(editor);
      else renderer = create(editor);
      mounted = true;
    });
  let mounted: boolean;
  const pressable = (testID: string) =>
    renderer.root
      .findAllByProps({ testID })
      .find((node) => typeof node.props.onPress === 'function')!;
  const row = () => pressable('agent.form.defaultWorkspaceFolder');
  const value = () => row().findByType(Text).props.children;

  beforeEach(() => {
    jest.clearAllMocks();
    mounted = false;
    mockPathname = '/agents/agent-1/edit';
    mockFocused = true;
    mockDefaultSshProfileId = null;
    mockDefaultFolderId = child.id;
    mockFolderQuery.mockImplementation((id) => ({ data: id === child.id ? child : root }));
    mockWorkspaceFolders.mockReturnValue({ data: [root, child] });
  });

  test.each(['pure', 'minimal'])(
    'keeps the saved mode and image model until a chat model is selected for %s',
    async (mode) => {
      mockImageAgent = true;
      try {
        renderEditor();
        act(() => pressable('agent.mode.title').props.onPress());
        await act(async () => pressable(mode).props.onPress());
        expect(mockUpdateAgent).not.toHaveBeenCalled();
        expect(mockToast.show).toHaveBeenCalledWith(
          expect.objectContaining({ label: 'agent.mode.chatModelRequired' }),
        );
        expect(pressable('agent.form.model').findByType(Text).props.children).toBe('Image');
      } finally {
        mockImageAgent = false;
      }
    },
  );

  test('opens FileWorkspaceFolderSheet, saves selection/unlink, ignores re-select, and preserves across mode changes', async () => {
    renderEditor();
    expect(value()).toBe('Reports');
    expect(mockWorkspaceFolders).not.toHaveBeenCalled();
    act(() => row().props.onPress());
    expect(renderer.root.findByProps({ testID: 'workspace-sheet-meta' }).props.children).toBe(
      `agent.form.defaultWorkspaceFolder:${child.id}:true`,
    );
    expect(pressable(child.id).findByType(Text).props.children).toBe('Reports');
    await act(async () => pressable(root.id).props.onPress());
    expect(mockUpdateAgent).toHaveBeenLastCalledWith('agent-1', {
      defaultWorkspaceFolderId: root.id,
    });
    expect(renderer.root.findAllByProps({ testID: 'workspace-sheet-meta' })).toHaveLength(0);

    act(() => row().props.onPress());
    await act(async () => pressable(root.id).props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledTimes(1);
    expect(renderer.root.findAllByProps({ testID: 'workspace-sheet-meta' })).toHaveLength(0);

    act(() => pressable('agent.mode.title').props.onPress());
    await act(async () => pressable('minimal').props.onPress());
    expect(row()).toBeUndefined();
    act(() => pressable('agent.mode.title').props.onPress());
    await act(async () => pressable('pure').props.onPress());
    expect(row()).toBeUndefined();
    act(() => pressable('agent.mode.title').props.onPress());
    await act(async () => pressable('standard').props.onPress());
    expect(value()).toBe('Workspace');

    act(() => row().props.onPress());
    await act(async () => pressable('file-workspace-unlink').props.onPress());
    expect(mockUpdateAgent).toHaveBeenLastCalledWith('agent-1', {
      defaultWorkspaceFolderId: null,
    });
    expect(value()).toBe('workspace.none');
  });

  test('reflects loading, trash, missing folder, and a committed external clear', () => {
    mockFolderQuery.mockReturnValue({ isLoading: true });
    renderEditor();
    expect(value()).toBe('library.loading');
    mockFolderQuery.mockReturnValue({ data: { ...child, deletedAt: 2 } });
    renderEditor();
    expect(value()).toBe('workspace.unavailable');
    act(() => row().props.onPress());
    expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).toContain(
      'workspace.unavailableHint',
    );
    mockFolderQuery.mockReturnValue({ data: null });
    renderEditor();
    expect(value()).toBe('workspace.unavailable');
    expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).toContain(
      'workspace.unavailableHint',
    );
    mockDefaultFolderId = null;
    renderEditor();
    expect(value()).toBe('workspace.none');
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  test('preserves a pending local selection when the previous default is purged', async () => {
    const save = Promise.withResolvers<void>();
    mockUpdateAgent.mockReturnValueOnce(save.promise);
    renderEditor();
    act(() => row().props.onPress());
    act(() => pressable(root.id).props.onPress());
    mockDefaultFolderId = null;
    renderEditor();
    expect(value()).toBe('Workspace');
    mockDefaultFolderId = root.id;
    renderEditor();
    await act(async () => save.resolve());
    expect(value()).toBe('Workspace');
  });

  test('applies an external clear after a pending default folder save settles', async () => {
    const save = Promise.withResolvers<void>();
    mockUpdateAgent.mockReturnValueOnce(save.promise);
    renderEditor();
    act(() => row().props.onPress());
    act(() => pressable(root.id).props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledWith('agent-1', {
      defaultWorkspaceFolderId: root.id,
    });

    mockDefaultFolderId = null;
    renderEditor();
    expect(value()).toBe('Workspace');

    await act(async () => save.resolve());
    expect(value()).toBe('workspace.none');
    expect(mockUpdateAgent).toHaveBeenCalledTimes(1);
  });

  test('disables file preview in sheet presentation and trusts a live folder over stale folder list cache', () => {
    act(() => {
      renderer = create(<AgentEditor agentId="agent-1" onClose={jest.fn()} presentation="sheet" />);
      mounted = true;
    });
    mockWorkspaceFolders.mockReturnValue({ data: [root], isRefreshing: false });
    act(() => row().props.onPress());

    expect(value()).toBe('Reports');
    expect(renderer.root.findByProps({ testID: 'workspace-sheet-meta' }).props.children).toBe(
      `agent.form.defaultWorkspaceFolder:${child.id}:false`,
    );
    expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).not.toContain(
      'workspace.unavailableHint',
    );
  });

  test('saves a selected Cherry IP preset through setAgentAvatar while editing', async () => {
    renderEditor();
    act(() => pressable('agent-editor-avatar-button').props.onPress());
    await act(async () => pressable('pick-cherry-whale-cobalt').props.onPress());
    expect(mockSetAgentAvatar).toHaveBeenCalledWith('agent-1', {
      preset: 'whale',
      color: 'cobalt',
    });
  });

  test('saves a selected emoji avatar through setAgentAvatar while editing', async () => {
    renderEditor();
    act(() => pressable('agent-editor-avatar-button').props.onPress());
    await act(async () => pressable('pick-emoji-rocket').props.onPress());
    expect(mockSetAgentAvatar).toHaveBeenCalledWith('agent-1', { emoji: '🚀' });
  });

  test('renders memory toggle and entry count and saves toggle changes', async () => {
    mockMemoryEnabled = true;
    mockMemoryEntryCount = 4;
    renderEditor();
    const toggle = pressable('agent-memory-toggle');
    expect(toggle.props.accessibilityState).toEqual({ checked: true });
    const manage = pressable('agent-memory-manage');
    expect(manage.findAllByType(Text).map((node) => node.props.children)).toContain(
      'agent.memory.entryCount',
    );
    await act(async () => toggle.props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledWith('agent-1', { memoryEnabled: false });
  });

  test('syncs memory toggle when agent.memoryEnabled changes externally without writing back', () => {
    mockMemoryEnabled = true;
    renderEditor();
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: true });

    mockMemoryEnabled = false;
    renderEditor();
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: false });
    expect(mockUpdateAgent).not.toHaveBeenCalled();

    mockMemoryEnabled = true;
    renderEditor();
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: true });
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  test('keeps a local memory toggle choice through stale server props while its save is in flight or failed', async () => {
    const save = Promise.withResolvers<void>();
    mockUpdateAgent.mockReturnValueOnce(save.promise);
    mockMemoryEnabled = true;
    renderEditor();

    act(() => pressable('agent-memory-toggle').props.onPress());
    expect(mockUpdateAgent).toHaveBeenCalledWith('agent-1', { memoryEnabled: false });
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: false });

    mockMemoryEnabled = false;
    renderEditor();
    mockMemoryEnabled = true;
    renderEditor();
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: false });

    await act(async () => save.reject(new Error('Save failed')));
    expect(pressable('agent-memory-toggle').props.accessibilityState).toEqual({ checked: false });
  });
});
