import type { ReactNode } from 'react';
import { TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LoginRoute } from '@/frontend/appShell/account';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';

import { AgentEditor } from '../AgentEditor';

const workspaceFolder = {
  id: '01900000-0000-7000-8000-000000000001',
  name: 'Research',
  parentId: null,
  deletedAt: null,
};
let mockAgentMode: 'standard' | 'minimal' = 'standard';
let mockAgentDefaultFolderId: string | null = null;
const mockSaveField = jest.fn();
const mockPush = jest.fn();
const mockDismissTo = jest.fn();
let mockPathname: string;
let mockFocused: boolean;
let mockLoginParams: { returnTo: string; cancelTo: string };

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
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@cherrystudio/ui/utils', () => ({ cn: (...classes: string[]) => classes.join(' ') }));
jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable } = jest.requireActual('react-native');
  const childrenOnly = ({ children }: { children: ReactNode }) => children;
  return {
    BottomSheet: ({ children, open }: { children: ReactNode; open: boolean }) =>
      open ? children : null,
    Button: () => null,
    OptionPickerBottomSheet: () => null,
    SearchField: () => null,
    Section: Object.assign(childrenOnly, {
      Header: childrenOnly,
      Item: () => null,
      SelectItem: ({ label, onPress }: { label: string; onPress: () => void }) => (
        <Pressable testID={label} onPress={onPress} />
      ),
    }),
    useAlert: () => ({ alert: { show: jest.fn() } }),
    useFieldText: (value: string, onChangeText: (text: string) => void) => [value, onChangeText],
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@/frontend/appShell/header/RouteHeader', () => ({ RouteHeader: () => null }));
jest.mock('@/frontend/appShell/navigation', () => ({ useOpenProviderSetup: () => jest.fn() }));
jest.mock('@/frontend/appShell/navigation/chat', () => ({}));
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
jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: () => null,
  AvatarImagePicker: () => null,
}));
jest.mock('@/frontend/components/EmptyIllustration', () => ({ EmptyIllustration: () => null }));
jest.mock('@/frontend/components/ModelRegistry', () => ({
  ModelRegistryGate: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/frontend/components/ModelPicker', () => ({
  ModelPickerDrawer: jest.requireActual(
    '@/frontend/components/ModelPicker/components/ModelPickerDrawer',
  ).ModelPickerDrawer,
  useModelPickerData: jest.requireMock('@/frontend/components/ModelPicker/hooks/useModelPickerData')
    .useModelPickerData,
}));
jest.mock('@/frontend/components/ModelPicker/hooks/useModelPickerData', () => ({
  useModelPickerData: () => ({
    getModelItem: () => undefined,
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
  useQuery: (path: string) => ({
    data: path === '/files/folders' ? [workspaceFolder] : workspaceFolder,
  }),
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (id?: string) => ({
    agent: id
      ? {
          id,
          name: 'Existing Agent',
          mode: mockAgentMode,
          defaultWorkspaceFolderId: mockAgentDefaultFolderId,
        }
      : undefined,
  }),
  useAgentMutations: () => ({}),
  useAgentToolBindingMutations: () => ({}),
  useAgentToolBindingsApi: () => ({ bindings: [] }),
}));
jest.mock('@/frontend/hooks/mcp/useMcpServers', () => ({
  useMcpServersApi: () => ({ servers: [] }),
}));
jest.mock('@/frontend/hooks/skill', () => ({ useAgentSkillsApi: () => ({ skills: [] }) }));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ state: mockCloudState, cloud: mockCloud }),
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => '#888' }));
jest.mock('../components/AgentToolsSection', () => ({ AgentToolsSection: () => null }));
jest.mock('../components/AgentSkillsSection', () => ({ AgentSkillsSection: () => null }));
jest.mock('../hooks/useAgentAutoSave', () => ({
  useAgentAutoSave: () => ({ saveField: mockSaveField, skillBindingUpdates: [] }),
}));

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer?.unmount()));

test('seeds the saved workspace in the standard editor and uses field save for a clear', () => {
  mockPathname = '/agents/edit';
  mockFocused = true;
  mockAgentDefaultFolderId = workspaceFolder.id;
  try {
    act(() => {
      renderer = create(<AgentEditor agentId="agent-1" />);
    });
    const row = renderer.root.findByProps({ label: 'agent.defaultWorkspace.title' });
    expect(row.props.value).toBe('Research');
    act(() => row.props.onPress());
    const picker = renderer.root.findByProps({ testID: 'agent-default-workspace-picker' });
    expect(picker.props.open).toBe(true);
    expect(picker.props.selectedValue).toBe(workspaceFolder.id);
    const none = picker.props.options.find(
      (item: { label: string }) => item.label === 'workspace.none',
    );
    act(() => picker.props.onValueChange(none.value));
    expect(mockSaveField).toHaveBeenCalledWith('defaultWorkspaceFolderId', null);

    act(() => renderer.unmount());
    mockAgentMode = 'minimal';
    act(() => {
      renderer = create(<AgentEditor agentId="agent-1" />);
    });
    expect(renderer.root.findAllByProps({ label: 'agent.defaultWorkspace.title' })).toHaveLength(0);
  } finally {
    mockAgentMode = 'standard';
    mockAgentDefaultFolderId = null;
  }
});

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
