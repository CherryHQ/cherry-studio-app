import { RadioGroup, Switch } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type PropsWithChildren, useEffect } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ConversationInteraction,
  ConversationSnapshot,
  OperationOutcome,
  ResourceValue,
} from '@/frontend/appShell/conversation';
import {
  type NavigationShellActions,
  NavigationShellActionsContext,
} from '@/frontend/appShell/navigationShell/state';
import { AssistantMessage, MessageContentProvider } from '@/frontend/components/Message';
import { PluginConnect } from '@/frontend/components/PluginConnect';
import type { InteractionForm } from '@/shared/contracts/interaction';
import { ModelPullError } from '@/shared/contracts/models';

import { LocalInteractionHost, SubagentDetail } from '../../SubagentActivity';
import { ConversationInteractionHost } from '../ConversationInteractionHost';
import { LocalApprovalDock } from '../LocalApprovalDock';

jest.mock('@/frontend/hooks/plugin', () => ({ usePluginConnections: () => ({ data: [] }) }));
jest.mock('@/frontend/components/Avatar', () => ({
  ProviderBrandAvatar: jest.requireActual('react-native').View,
}));
jest.mock('@/frontend/components/PluginIcon', () => ({
  PluginIcon: jest.requireActual('react-native').View,
}));

const mockToast = jest.fn();
const mockDismissInput = jest.fn();
const mockRecipientQuery = jest.fn((_path?: unknown, _options?: unknown) => ({
  data: undefined as { name: string } | undefined,
  isPending: false,
  refetch: jest.fn(),
}));

function createComposerExpansionMock() {
  let dockHeight = 0;
  return {
    actions: { collapse: jest.fn(), expand: jest.fn(), resizeContent: jest.fn() },
    meta: {
      compactDockHeight: {
        get: () => dockHeight,
        set: (next: number | ((current: number) => number)) => {
          dockHeight = typeof next === 'function' ? next(dockHeight) : next;
        },
      },
    },
    state: { isExpanded: false, isPresented: false },
  };
}

let mockComposerExpansion = createComposerExpansionMock();
let composerMountCount = 0;

const mockRuntimeAvailability = jest.fn(() => ({ status: 'supported', sharedLinux: true }));

const mockChild = {
  id: 'child',
  originId: 'parent-answer',
  answerId: 'child-answer',
  callId: 'delegate',
  description: 'Read notes',
  state: 'running' as const,
  hasAnswer: true,
};
const mockAnswers = jest.fn((id?: string) => ({ answers: new Map(), isError: Boolean(id) }));
let mockChildSnapshot: ConversationSnapshot;
let mockOtherPendingApprovalCount = 0;
jest.mock('@/frontend/components/Message', () => ({
  AssistantMessage: () => null,
  MessageContentProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('@/frontend/components/Subagent', () => ({
  ...jest.requireActual('@/frontend/components/Subagent/subagentStatus'),
  useSubagents: () => ({
    waiting: mockChild,
    otherPendingApprovalCount: mockOtherPendingApprovalCount,
  }),
}));
jest.mock('../../../runtime', () => ({
  useAgentChatClient: () => ({}),
  useAgentSessionState: () => mockChildSnapshot,
  useAgentAnswers: (id?: string) => mockAnswers(id),
}));
jest.mock('../../../runtime/localConversationView', () => ({
  createLocalConversationProjector: () => ({ snapshot: (value: ConversationSnapshot) => value }),
}));

const mockSetup = {
  connect: jest.fn(),
  inspect: jest.fn(),
  configureProvider: jest.fn(),
  connectMcp: jest.fn(),
};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: (key: string) =>
    key === 'runtimePlugins' ? { availability: mockRuntimeAvailability } : mockSetup,
  useQuery: (path: unknown, options: unknown) => mockRecipientQuery(path, options),
}));

jest.mock('@test/cherry-ui/background-press', () => ({
  BackgroundPressExclusion: jest.requireActual('react-native').View,
}));
jest.mock('@test/cherry-ui/button', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    Button: Object.assign((props: object) => createElement(Pressable, props), { Label: Text }),
  };
});
jest.mock('@test/cherry-ui/input', () => ({
  Input: jest.requireActual('react-native').TextInput,
}));
jest.mock('@test/cherry-ui/surface', () => ({
  Surface: jest.requireActual('react-native').View,
}));
jest.mock('@test/cherry-ui/tactile-pressable', () => ({
  TactilePressable: jest.requireActual('react-native').Pressable,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text, View } = jest.requireActual('react-native');
  return {
    BrandAvatar: jest.requireActual('@cherrystudio/ui/components').BrandAvatar,
    NoticeLine: jest.requireActual('@cherrystudio/ui/components').NoticeLine,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    InteractionCard: jest.requireActual('@cherrystudio/ui/components').InteractionCard,
    RadioGroup: jest.requireActual('@cherrystudio/ui/components').RadioGroup,
    Button: jest.requireActual('@cherrystudio/ui/components').Button,
    MessagePart: {
      Detail: ({ children, footer }: PropsWithChildren<{ footer?: React.ReactNode }>) =>
        createElement(View, null, children, footer),
      Placeholder: ({ label }: { label: string }) => createElement(Text, null, label),
    },
    ContentState: {
      Empty: ({ title }: { title: string }) => createElement(Text, { testID: 'empty' }, title),
      Error: ({
        primaryAction,
        title,
      }: {
        primaryAction?: { children: string; onPress: () => void };
        title: string;
      }) =>
        createElement(
          View,
          { testID: 'interaction-error-state' },
          createElement(Text, null, title),
          primaryAction
            ? createElement(
                Pressable,
                { onPress: primaryAction.onPress, testID: 'interaction-retry-action' },
                createElement(Text, null, primaryAction.children),
              )
            : null,
        ),
      Loading: ({ title }: { title: string }) =>
        createElement(
          View,
          { testID: 'interaction-loading-state' },
          createElement(Text, null, title),
        ),
    },
    Slider: 'Slider',
    DisclosureContent: View,
    DisclosureChevron: View,
    TextField: Object.assign(View, { Label: Text }),
    Input: jest.requireActual('react-native').TextInput,
    Switch: (props: { onValueChange: (value: boolean) => void; value: boolean }) =>
      createElement(Pressable, {
        onPress: () => props.onValueChange(!props.value),
        testID: 'interaction-switch',
      }),
    useComposerExpansion: () => mockComposerExpansion,
    useToast: () => ({ toast: { show: mockToast } }),
  };
});

jest.mock('@/frontend/components/Composer', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ComposerDock: ({
      children,
      onHeightChange,
      ...rest
    }: PropsWithChildren<{ onHeightChange?: (height: number) => void }>) =>
      createElement(View, { ...rest, onHeightChange, testID: 'composer-dock' }, children),
    useComposerKeyboardInterruption: () => mockDismissInput(),
  };
});

jest.mock('@/frontend/components/MarkdownText', () => ({ MarkdownText: () => null }));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailValue: () => null }));
jest.mock('@/frontend/components/TextChangePreview', () => ({ TextChangePreview: () => null }));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: jest.fn(async () => undefined) },
  useReanimatedKeyboardAnimation: () => ({ height: { get: () => 0 }, progress: { get: () => 0 } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (factory: () => object) => factory(),
  useSharedValue: (initial: boolean) => {
    let current = initial;
    return {
      get: () => current,
      set: (next: boolean) => {
        current = next;
      },
    };
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (params?.current !== undefined && params?.total !== undefined)
        return `${params.current} / ${params.total}`;
      if (params?.count !== undefined) return `${key}:${params.count}`;
      return params?.title !== undefined ? `${key}:${String(params.title)}` : key;
    },
  }),
}));

let renderer: ReactTestRenderer;
let queryClient: QueryClient;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function ComposerMarker() {
  useEffect(() => {
    composerMountCount += 1;
  }, []);
  return null;
}

function fixture() {
  const respond = jest.fn(async () => ({
    state: 'pending' as const,
    operationId: 'command' as never,
  }));
  const cancel = jest.fn(async () => ({ state: 'applied' as const, value: undefined }));
  const read = jest.fn(async (_signal: AbortSignal): Promise<ResourceValue> => ({
    kind: 'json' as const,
    complete: true as const,
    value: { command: 'pnpm test' },
  }));
  let snapshot: ConversationSnapshot = {
    title: '',
    freshness: { state: 'current' },
    liveMessages: [],
    interactions: [
      {
        id: 'decision',
        kind: 'decision',
        title: 'Run shell',
        toolName: 'bash',
        state: 'pending',
        input: { kind: 'deferred', key: 'input', read },
        respond: { availability: { state: 'enabled' }, execute: respond },
      },
    ],
    executions: [
      {
        id: 'execution',
        state: 'awaiting-approval',
        cancel: { availability: { state: 'enabled' }, execute: cancel },
      },
    ],
  };
  return {
    respond,
    read,
    get snapshot() {
      return snapshot;
    },
    update(next: ConversationSnapshot) {
      snapshot = next;
    },
  };
}

async function renderHost(
  test: ReturnType<typeof fixture>,
  sessionId: string | undefined = 'session-1',
  isSheet = false,
  onHeightChange?: (height: number) => void,
  Host:
    | typeof LocalInteractionHost
    | typeof ConversationInteractionHost = ConversationInteractionHost,
) {
  await act(async () => {
    const tree = (
      <QueryClientProvider client={queryClient}>
        <Host
          composerDockProps={{ layoutMode: 'expandable-overlay', onHeightChange }}
          isSheet={isSheet}
          sessionId={sessionId}
          snapshot={test.snapshot}
        >
          <ComposerMarker />
        </Host>
      </QueryClientProvider>
    );
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
    await settle();
  });
  await act(settle);
}

function findByTestID(testID: string) {
  return renderer.root.findAll((node) => node.props.testID === testID)[0];
}

function findHostByTestID(testID: string) {
  return renderer.root.findAll(
    (node) => node.props.testID === testID && typeof node.type === 'string',
  )[0];
}

function findPressableByTestID(testID: string) {
  return renderer.root.findAll(
    (node) => node.props.testID === testID && typeof node.props.onPress === 'function',
  )[0];
}

function queryByTestID(testID: string) {
  return renderer.root.findAll((node) => node.props.testID === testID);
}

function queryHostByTestID(testID: string) {
  return renderer.root.findAll(
    (node) => node.props.testID === testID && typeof node.type === 'string',
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockComposerExpansion = createComposerExpansionMock();
  composerMountCount = 0;
  mockRecipientQuery.mockReturnValue({ data: undefined, isPending: false, refetch: jest.fn() });
  queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined!;
  queryClient.clear();
});

function connectionFixture(kind: 'provider' | 'mcp' | 'plugin' = 'provider', modelId?: string) {
  const test = fixture();
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0],
        title: 'Connection',
        toolName: 'service_connect',
        localServiceSetup: true,
        input: {
          kind: 'inline',
          value: {
            kind: 'json',
            complete: true,
            value: {
              sessionId: 'session-1',
              profileId: 'local',
              kind,
              ...(modelId ? { modelId } : {}),
              ...(kind === 'plugin'
                ? { name: 'github', target: 'github', destination: 'https://github.com' }
                : {
                    name: 'DeepSeek',
                    target: 'deepseek',
                    destination: 'https://api.deepseek.com',
                  }),
            },
          },
        },
      },
    ],
  });
  return test;
}

it('submits private input once to the local service and only the decision to the conversation', async () => {
  mockSetup.inspect
    .mockResolvedValueOnce({ type: 'provider', key: true, signIn: false })
    .mockResolvedValue({ type: 'ready' });
  const test = connectionFixture();
  await renderHost(test);
  const value = 'private-canary';
  expect(queryByTestID('tool-approval-approve')).toHaveLength(0);
  expect(findByTestID('service-setup-private').props.type).toBe('password');
  await act(async () => findByTestID('service-setup-private').props.onChangeText(value));
  await act(async () => {
    const submit = findPressableByTestID('service-setup-submit').props.onPress;
    submit();
    submit();
    await settle();
  });
  expect(mockSetup.configureProvider).toHaveBeenCalledTimes(1);
  expect(mockSetup.configureProvider).toHaveBeenCalledWith(
    expect.objectContaining({ approvalId: 'decision' }),
    expect.anything(),
    value,
  );
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
  expect(
    JSON.stringify([test.snapshot, test.respond.mock.calls, mockToast.mock.calls]),
  ).not.toContain(value);
});
it('preserves a plugin attempt on collapse and aborts it when its chat card is cancelled', async () => {
  mockSetup.inspect.mockResolvedValue({
    type: 'plugin',
    entry: { id: 'github', icon: 'github', authMethods: [] },
  });
  const test = connectionFixture('plugin');
  await renderHost(test);
  const signal: AbortSignal = renderer.root.findByType(PluginConnect).props.task.signal;
  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(signal.aborted).toBe(false);
  await act(async () => findByTestID('interaction-dock-expand').props.onPress());
  expect(renderer.root.findByType(PluginConnect).props.task.signal).toBe(signal);
  await act(async () => findPressableByTestID('service-setup-cancel').props.onPress());
  expect(signal.aborted).toBe(true);
  expect(test.respond.mock.calls).toEqual([[{ kind: 'deny' }]]);
});

it('shows the permission summary and lets people read details without resetting private input', async () => {
  mockSetup.inspect.mockResolvedValue({
    type: 'plugin',
    entry: {
      id: 'github',
      icon: 'github',
      links: { credentials: 'https://github.com' },
      authMethods: [
        {
          id: 'personal_token',
          kind: 'credentials',
          requiresDisconnect: true,
          fields: [{ id: 'token', secret: true, maxLength: 4096 }],
        },
      ],
    },
  });
  const test = connectionFixture('plugin');
  await renderHost(test);
  const rendered = () => JSON.stringify(renderer.toJSON());
  expect(rendered()).toContain('plugins.catalog.github.authMethods.personal_token.summary');
  expect(rendered()).not.toContain('chat.connection.private');
  expect(rendered()).not.toContain('plugins.catalog.github.authMethods.personal_token.setup');
  await act(async () => findByTestID('plugin-field-token').props.onChangeText('private-canary'));
  const toggle = async () =>
    act(async () => findPressableByTestID('plugin-connection-details').props.onPress());
  await toggle();
  expect(rendered()).toContain('plugins.catalog.github.authMethods.personal_token.setup');
  expect(rendered()).toContain('chat.connection.private');
  await toggle();
  expect(rendered()).not.toContain('plugins.catalog.github.authMethods.personal_token.setup');
  expect(findByTestID('plugin-field-token').props).toMatchObject({
    type: 'password',
    value: 'private-canary',
  });
  expect(test.respond).not.toHaveBeenCalled();
  await act(async () => findByTestID('plugin-field-token').props.onChangeText('updated-canary'));
  mockSetup.inspect.mockResolvedValueOnce({ type: 'plugin' }).mockResolvedValue({ type: 'ready' });
  await act(async () => {
    findPressableByTestID('plugin-connect-submit').props.onPress();
    await settle();
  });
  expect(mockSetup.connect).toHaveBeenCalledWith(
    { pluginId: 'github', authMethod: 'personal_token', fields: { token: 'updated-canary' } },
    expect.anything(),
  );
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
  expect(
    JSON.stringify([test.snapshot, test.respond.mock.calls, mockToast.mock.calls]),
  ).not.toContain('canary');
});

it('keeps each renewed header masked and delivers the entire map only to the native service', async () => {
  mockSetup.inspect
    .mockResolvedValueOnce({ type: 'mcp', canAuthorize: false, renewal: 'headers' })
    .mockResolvedValue({ type: 'ready' });
  const test = connectionFixture('mcp');
  await renderHost(test);
  await act(async () => findPressableByTestID('service-setup-headers').props.onPress());
  const first = findByTestID('service-setup-private');
  expect(first.props.type).toBe('password');
  await act(async () => first.props.onChangeText('X-Key=canary-one'));
  await act(async () => findPressableByTestID('service-setup-add-header').props.onPress());
  const second = findByTestID('service-setup-private-1');
  expect(second.props.type).toBe('password');
  await act(async () => second.props.onChangeText('X-Client=canary-two'));
  await act(async () => {
    findPressableByTestID('service-setup-submit').props.onPress();
    await settle();
  });
  expect(mockSetup.connectMcp).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    type: 'headers',
    value: 'X-Key=canary-one\nX-Client=canary-two',
  });
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
  expect(
    JSON.stringify([test.snapshot, test.respond.mock.calls, mockToast.mock.calls]),
  ).not.toContain('canary-');
});

it('retains masked header rows only while the same local request is pending', async () => {
  mockSetup.inspect.mockResolvedValue({ type: 'mcp', canAuthorize: true });
  const test = connectionFixture('mcp');
  await renderHost(test);
  const press = async (id: string) => act(async () => findByTestID(id).props.onPress());
  await press('service-setup-headers');
  await act(async () =>
    findByTestID('service-setup-private').props.onChangeText('X-Test=private-canary'),
  );
  await press('service-setup-add-header');
  await press('interaction-dock-collapse');
  expect(findByTestID('interaction-dock-expand')).toBeDefined();
  await press('interaction-dock-expand');
  expect(findByTestID('service-setup-private')?.props).toMatchObject({
    value: 'X-Test=private-canary',
    type: 'password',
  });
  expect(findByTestID('service-setup-private-1').props.value).toBe('');
  expect(test.respond).not.toHaveBeenCalled();
  expect(JSON.stringify(test.snapshot)).not.toContain('private-canary');
  test.update({
    ...test.snapshot,
    interactions: [{ ...test.snapshot.interactions[0], id: 'new-request' }],
  });
  await renderHost(test);
  expect(queryByTestID('service-setup-private')).toHaveLength(0);
  await press('service-setup-headers');
  expect(findByTestID('service-setup-private').props.value).toBe('');
});

it('keeps the remaining private header and discards it when switching methods', async () => {
  mockSetup.inspect.mockResolvedValue({ type: 'mcp', canAuthorize: true });
  const test = connectionFixture('mcp');
  await renderHost(test);
  const press = async (id: string) => act(async () => findPressableByTestID(id).props.onPress());
  await press('service-setup-headers');
  await act(async () => findByTestID('service-setup-private').props.onChangeText('X-A=first'));
  await press('service-setup-add-header');
  await act(async () => findByTestID('service-setup-private-1').props.onChangeText('X-B=second'));
  await press('service-setup-remove-header-0');
  expect(findByTestID('service-setup-private').props).toMatchObject({
    type: 'password',
    value: 'X-B=second',
  });
  expect(queryByTestID('service-setup-remove-header-1')).toHaveLength(0);
  await press('service-setup-back');
  await press('service-setup-token');
  expect(findByTestID('service-setup-private').props).toMatchObject({
    type: 'password',
    value: '',
  });
  expect(test.respond).not.toHaveBeenCalled();
  expect(mockSetup.connectMcp).not.toHaveBeenCalled();
});

it('offers reauthorization instead of private headers for a saved OAuth server', async () => {
  mockSetup.inspect.mockResolvedValue({ type: 'mcp', canAuthorize: true, renewal: 'oauth' });
  const test = connectionFixture('mcp');
  await renderHost(test);
  expect(findPressableByTestID('service-setup-reauthorize')).toBeDefined();
  expect(queryByTestID('service-setup-headers')).toHaveLength(0);
  expect(queryByTestID('service-setup-token')).toHaveLength(0);
  expect(test.respond).not.toHaveBeenCalled();
});

it('keeps a rejected key masked for correction and only approves the successful retry', async () => {
  const test = connectionFixture();
  mockSetup.inspect.mockResolvedValue({ type: 'provider', key: true, signIn: false });
  mockSetup.configureProvider.mockRejectedValueOnce(new ModelPullError({ reasonCode: 'auth' }));
  await renderHost(test);
  const submit = async (key: string) => {
    await act(async () => findByTestID('service-setup-private').props.onChangeText(key));
    await act(async () => {
      findPressableByTestID('service-setup-submit').props.onPress();
      await settle();
    });
  };
  await submit('wrong-key');
  expect(test.respond).not.toHaveBeenCalled();
  expect(findByTestID('service-setup-private').props).toMatchObject({
    type: 'password',
    value: 'wrong-key',
  });
  mockSetup.inspect.mockResolvedValue({ type: 'ready' });
  await submit('corrected-key');
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
  expect(queryByTestID('service-setup-private')).toHaveLength(0);
});

it.each(['disabled', 'missing'])(
  'offers alternatives without another credential or a second write for a %s model',
  async (reason) => {
    const test = connectionFixture('provider', 'unavailable-model');
    if (reason === 'disabled')
      mockSetup.inspect.mockResolvedValue({ type: 'model-unavailable', reason });
    else {
      mockSetup.inspect.mockResolvedValue({ type: 'provider', authorized: true });
      mockSetup.configureProvider.mockResolvedValueOnce('model-unavailable');
    }
    await renderHost(test);
    if (reason === 'missing')
      await act(async () => {
        findPressableByTestID('service-setup-provider').props.onPress();
        await settle();
      });
    expect(queryByTestID('service-setup-private')).toHaveLength(0);
    expect(queryByTestID('service-setup-provider')).toHaveLength(0);
    expect(test.respond).not.toHaveBeenCalled();
    await act(async () => findPressableByTestID('service-setup-alternatives').props.onPress());
    expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
    expect(mockSetup.configureProvider).toHaveBeenCalledTimes(reason === 'disabled' ? 0 : 1);
  },
);

it('recovers a completed connection without asking for another credential or a second approval', async () => {
  mockSetup.inspect.mockResolvedValue({ type: 'ready' });
  const test = connectionFixture();
  await renderHost(test);
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
  expect(mockSetup.configureProvider).not.toHaveBeenCalled();
});
it('keeps the task pending after a partial save, and cancellation never submits another action', async () => {
  const test = connectionFixture();
  mockSetup.inspect
    .mockResolvedValueOnce({ type: 'provider', key: true, signIn: false })
    .mockResolvedValue({ type: 'provider', authorized: true });
  mockSetup.configureProvider.mockRejectedValueOnce(new Error('private-canary'));
  await renderHost(test);
  await act(async () => findByTestID('service-setup-private').props.onChangeText('private-canary'));
  await act(async () => {
    findPressableByTestID('service-setup-submit').props.onPress();
    await settle();
  });
  expect(test.respond).not.toHaveBeenCalled();
  expect(queryByTestID('service-setup-private')).toHaveLength(0);
  expect(findByTestID('service-setup-provider')).toBeDefined();
  expect(JSON.stringify(renderer.toJSON())).not.toContain('private-canary');
  await act(async () => findByTestID('service-setup-cancel').props.onPress());
  expect(test.respond.mock.calls).toEqual([[{ kind: 'deny' }]]);
});

it.each(['run', 'npm', 'pip'])(
  'offers explicit session approval for a local %s operation',
  async (action) => {
    const test = fixture();
    test.update({
      ...test.snapshot,
      interactions: [
        { ...test.snapshot.interactions[0]!, toolName: 'run_workspace', canRemember: true },
      ],
    });
    test.read.mockResolvedValue({
      kind: 'json',
      complete: true,
      value: { action, args: ['example'] },
    });
    await renderHost(test);
    expect(findByTestID('tool-approval-approve').props.label).toBe('chat.tool.approval.once');
    await act(async () => findByTestID('tool-approval-session').props.onPress());
    expect(test.respond).toHaveBeenCalledWith({ kind: 'approve', rememberForSession: true });
  },
);

it.each([
  ['run', true, 'writeProjectHint'],
  ['run', false, null],
  ['npm', false, 'installHint'],
  ['pip', false, 'installHint'],
] as const)(
  'discloses %s access for the actual mount (%s) with session approval when offered',
  async (action, mounted, hint) => {
    const test = fixture();
    test.update({
      ...test.snapshot,
      interactions: [
        { ...test.snapshot.interactions[0]!, toolName: 'run_workspace', canRemember: true },
      ],
    });
    test.read.mockResolvedValue({
      kind: 'json',
      complete: true,
      value: {
        action,
        ...(mounted
          ? { projectMounted: true, projectName: 'Game Assets', attachments: ['icon.png'] }
          : {}),
        args: ['process', 'main file'],
      },
    });
    await renderHost(test);
    expect(findByTestID('tool-approval-session')).toBeDefined();
    expect(findByTestID('tool-approval-approve').props.label).toBe('chat.tool.approval.once');
    const content = JSON.stringify(renderer.toJSON());
    if (mounted) {
      expect(content).toContain('Game Assets');
      expect(content).toContain('icon.png');
    }
    if (hint) expect(content).toContain('chat.tool.approval.' + hint);
    if (!mounted) expect(content).not.toContain('chat.tool.approval.writeProjectHint');
    expect(content).toContain('chat.tool.approval.linuxHint');
  },
);

it('does not offer session approval without a backend grant scope', async () => {
  const test = fixture();
  await renderHost(test);
  expect(queryByTestID('tool-approval-session')).toHaveLength(0);
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0]!,
        id: 'write',
        toolName: 'run_workspace',
        input: {
          kind: 'inline',
          value: {
            kind: 'json',
            complete: true,
            value: { action: 'run', args: ['pwd'], projectMounted: true },
          },
        },
      },
    ],
  });
  await renderHost(test);
  expect(queryByTestID('tool-approval-session')).toHaveLength(0);
});

it('shows the local tool title and expandable preview above the composer and submits approval', async () => {
  const test = fixture();
  await renderHost(test);

  const dock = findHostByTestID('tool-approval-dock');
  expect(StyleSheet.flatten(dock.props.style)).toMatchObject({
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  });
  expect(findByTestID('interaction-dock-keyboard-spacer')).toBeDefined();
  expect(composerMountCount).toBe(1);
  const composerSlot = findHostByTestID('interaction-dock-composer-slot');
  expect(composerSlot.props.accessibilityElementsHidden).toBe(true);
  expect(composerSlot.props.pointerEvents).toBe('none');
  expect(StyleSheet.flatten(composerSlot.props.style)).toMatchObject({ opacity: 0 });
  expect(findByTestID('tool-approval-preview')).toBeDefined();
  expect(dock.findByProps({ children: 'Run shell' })).toBeDefined();
  expect(dock.findAllByProps({ children: 'bash' })).toHaveLength(0);
  expect(findByTestID('tool-approval-approve').props.tone).toBe('primary');
  expect(findByTestID('tool-approval-deny').props.tone).toBe('secondary');

  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({ kind: 'approve' });
  expect(mockToast).not.toHaveBeenCalled();

  await act(async () => findPressableByTestID('tool-approval-preview').props.onPress());
  expect(
    findByTestID('tool-approval-dock').findAll(
      (node) => node.props.testID === 'interaction-dock-inline-detail',
    ).length,
  ).toBeGreaterThan(0);

  await act(async () => findPressableByTestID('tool-approval-preview').props.onPress());
  expect(queryByTestID('interaction-dock-inline-detail')).toHaveLength(0);

  await renderHost(test, 'session-1', true);
  expect(queryByTestID('interaction-dock-keyboard-spacer')).toHaveLength(0);
});

it('surfaces filename and scope in the collapsed bar for library_authorize_file approvals', async () => {
  const test = fixture();
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0]!,
        title: 'Authorize library file',
        toolName: 'library_authorize_file',
      },
    ],
  });
  test.read.mockResolvedValue({
    kind: 'json',
    complete: true,
    value: {
      name: 'quarterly-photo.png',
      scope: 'local_file_processing',
      revision: 7,
      file_id: '00000000-0000-7000-8000-000000000001',
      file_entry_id: '00000000-0000-7000-8000-000000000002',
    },
  });

  await renderHost(test);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(
    findByTestID('tool-approval-preview').findByProps({
      children: 'quarterly-photo.png · chat.builtinTool.library.authorizeScope',
    }),
  ).toBeDefined();

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  const collapsedBar = findByTestID('interaction-dock-collapsed');
  expect(
    collapsedBar.findAllByProps({
      children:
        'chat.interaction.pendingBanner:quarterly-photo.png · chat.builtinTool.library.authorize',
    }).length,
  ).toBeGreaterThan(0);
});

it('submits only once per active approval and isolates a new request from a late response', async () => {
  const test = fixture();
  const creation = Promise.withResolvers<OperationOutcome<void>>();
  const installation = Promise.withResolvers<OperationOutcome<void>>();
  const respondToCreation = jest.fn(() => creation.promise);
  const respondToInstallation = jest.fn(() => installation.promise);
  const first: ConversationInteraction = {
    ...test.snapshot.interactions[0],
    id: 'create',
    title: 'Create Skill',
    toolName: 'create_skill',
    input: {
      kind: 'inline',
      value: {
        kind: 'json',
        complete: true,
        value: { name: 'notes', description: 'Organize notes', instructions: 'Summarize.' },
      },
    },
    respond: { availability: { state: 'enabled' }, execute: respondToCreation },
  };
  const next: ConversationInteraction = {
    ...first,
    id: 'install',
    title: 'Install Skill',
    toolName: 'install_skill',
    input: {
      kind: 'inline',
      value: { kind: 'json', complete: true, value: { url: 'https://skills.cherryin.ai/example' } },
    },
    respond: { availability: { state: 'enabled' }, execute: respondToInstallation },
  };
  test.update({ ...test.snapshot, interactions: [first, next] });
  await renderHost(test);
  expect(
    renderer.root.findByProps({ children: 'chat.tool.approval.pendingCount:2' }),
  ).toBeDefined();
  expect(renderer.root.findAllByProps({ children: first.title })).toHaveLength(0);
  expect(findByTestID('tool-approval-approve').props.label).toBe('skills.create.name');
  await act(async () => findPressableByTestID('tool-approval-preview').props.onPress());
  expect(
    renderer.root.findByProps({ children: 'skills.approval.createDescription' }),
  ).toBeDefined();

  // Both taps can reach the handlers before React renders the disabled buttons.
  await act(async () => {
    findByTestID('tool-approval-approve').props.onPress();
    findByTestID('tool-approval-deny').props.onPress();
  });
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  expect(findByTestID('tool-approval-deny').props.disabled).toBe(true);
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(respondToCreation).toHaveBeenCalledTimes(1);
  expect(respondToCreation).toHaveBeenCalledWith({ kind: 'approve' });
  expect(respondToInstallation).not.toHaveBeenCalled();

  test.update({ ...test.snapshot, interactions: [next] });
  await renderHost(test);
  expect(queryByTestID('interaction-dock-inline-detail')).toHaveLength(0);
  expect(findByTestID('tool-approval-approve').props).toMatchObject({
    label: 'skills.candidate.install',
    disabled: false,
  });
  expect(findByTestID('tool-approval-deny').props).toMatchObject({
    label: 'common.cancel',
    disabled: false,
  });
  act(() => {
    const dock = renderer.root.findByType(LocalApprovalDock);
    void dock.props.onRespond({ approvalId: first.id, approved: true });
  });
  expect(respondToInstallation).not.toHaveBeenCalled();
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(respondToInstallation).toHaveBeenCalledWith({ kind: 'deny' });
  expect(respondToCreation).toHaveBeenCalledTimes(1);

  await act(async () => creation.resolve({ state: 'applied', value: undefined }));
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  await act(async () => installation.resolve({ state: 'applied', value: undefined }));
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(false);
});

it('allows only denial when the health data recipient is unavailable', async () => {
  const test = fixture();
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0],
        toolName: 'health_get_summary',
        healthDataSharing: { providerId: 'model-provider' },
      },
    ],
  });
  await renderHost(test);
  expect(renderer.root.findByProps({ children: 'health.recipientUnavailable' })).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  expect(findByTestID('tool-approval-deny').props.disabled).toBe(false);
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({ kind: 'deny' });
});

it('collapses the interaction dock into a pending strip above the composer and retains typed drafts on expand', async () => {
  const test = fixture();
  const approvalWithReason: InteractionForm = {
    version: 1,
    formType: 'local-permission',
    title: 'Allow file write?',
    dismissActionId: 'deny',
    blocks: [{ kind: 'code', text: 'src/shared/remoteConfig.ts' }],
    actions: [
      { id: 'allow-once', label: 'Allow once', tone: 'primary', submitMode: 'always' },
      {
        id: 'deny',
        label: 'Deny',
        labelKey: 'deny',
        tone: 'destructive',
        submitMode: 'always',
        isDismiss: true,
      },
    ],
    fields: [{ id: 'reason', label: 'Reason', kind: 'text', collapsible: true }],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: approvalWithReason });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);

  const sheet = findHostByTestID('remote-interaction-sheet');
  expect(StyleSheet.flatten(sheet.props.style)).toMatchObject({
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  });
  expect(findByTestID('interaction-dock-keyboard-spacer')).toBeDefined();

  const reasonInput = () => findByTestID('remote-interaction-field-reason');
  const denyOrSend = () => findByTestID('remote-interaction-action-deny');

  expect(
    denyOrSend().findAllByProps({ children: 'remoteAgent.form.action.deny' }).length,
  ).toBeGreaterThan(0);

  act(() => reasonInput().props.onChangeText('Only edit docs'));
  expect(denyOrSend().findAllByProps({ children: 'chat.interaction.send' }).length).toBeGreaterThan(
    0,
  );

  // Expanding and collapsing inline block details inside the floating dock preserves typed drafts.
  await act(async () => findPressableByTestID('remote-interaction-preview').props.onPress());
  expect(
    findByTestID('remote-interaction-sheet').findAll(
      (node) => node.props.testID === 'interaction-dock-inline-detail',
    ).length,
  ).toBeGreaterThan(0);
  await act(async () => findPressableByTestID('remote-interaction-preview').props.onPress());
  expect(queryByTestID('interaction-dock-inline-detail')).toHaveLength(0);
  expect(reasonInput().props.value).toBe('Only edit docs');

  // Collapse reveals the composer below a slim recovery pill without losing the typed reason.
  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(
    findByTestID('composer-dock').findAll(
      (node) => node.props.testID === 'interaction-dock-collapsed',
    ).length,
  ).toBeGreaterThan(0);
  expect(renderer.root.findAllByType(ComposerMarker)).toHaveLength(1);
  expect(queryByTestID('remote-interaction-sheet')).toHaveLength(0);

  await act(async () => findByTestID('interaction-dock-expand').props.onPress());
  expect(findByTestID('remote-interaction-sheet')).toBeDefined();
  expect(reasonInput().props.value).toBe('Only edit docs');

  await act(async () => denyOrSend().props.onPress());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'submit',
    actionId: 'deny',
    values: { reason: 'Only edit docs' },
  });
});

it('keeps dock visible but disabled during cached freshness, re-enables on recovery, and clears sensitive cache on retirement', async () => {
  const test = fixture();
  const connected = test.snapshot;
  await renderHost(test);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(false);

  test.update({
    ...connected,
    freshness: { state: 'cached', reason: 'offline' },
    interactions: connected.interactions.map((item) => ({
      ...item,
      respond: { availability: { state: 'disabled', reason: 'offline' }, execute: test.respond },
    })),
  });
  await renderHost(test);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  expect(findByTestID('tool-approval-deny').props.disabled).toBe(true);
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(ComposerMarker)).toHaveLength(1);

  test.update(connected);
  await renderHost(test);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(false);

  await act(async () =>
    test.update({
      ...test.snapshot,
      freshness: { state: 'retired' },
      interactions: [],
      executions: [],
    }),
  );
  await renderHost(test);
  expect(queryByTestID('tool-approval-dock')).toHaveLength(0);
  expect(
    queryClient
      .getQueryCache()
      .findAll()
      .every((query) => !query.state.data),
  ).toBe(true);
});

it('aborts pending deferred read on unmount before input finishes', async () => {
  const test = fixture();
  test.read.mockImplementation(() => new Promise(() => {}));
  await renderHost(test);

  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();

  const signal = test.read.mock.calls[0][0];
  await act(async () => renderer.unmount());
  renderer = undefined!;
  expect(signal.aborted).toBe(true);
});

it('renders multi-step question forms in numbered rows and retains answers across navigation and collapse', async () => {
  const test = fixture();
  const questionForm: InteractionForm = {
    version: 1,
    formType: 'question',
    title: 'Question',
    presentation: 'stepper',
    dismissActionId: 'cancel',
    steps: [
      { id: 's1', fieldIds: ['q1'] },
      { id: 's2', fieldIds: ['q2'] },
    ],
    actions: [
      {
        id: 'cancel',
        label: 'Cancel',
        labelKey: 'cancel',
        tone: 'secondary',
        submitMode: 'always',
        isDismiss: true,
      },
      {
        id: 'submit',
        label: 'Submit',
        labelKey: 'submit',
        tone: 'primary',
        submitMode: 'validate-required',
      },
    ],
    fields: [
      {
        id: 'q1',
        label: 'Strategy?',
        kind: 'select',
        required: true,
        multiple: false,
        options: [
          { value: 'minimal', label: 'Keep minimal' },
          { value: 'refactor', label: 'Also refactor' },
        ],
        customText: { mode: 'note' },
      },
      {
        id: 'q2',
        label: 'Checks?',
        kind: 'select',
        required: true,
        multiple: true,
        options: [
          { value: 'tests', label: 'Unit tests' },
          { value: 'i18n', label: 'i18n check' },
        ],
        customText: { mode: 'note' },
      },
    ],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: questionForm });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      kind: 'question',
      hasForm: true,
    })),
  });
  await renderHost(test);

  expect(renderer.root.findByProps({ children: 'Strategy?' })).toBeDefined();
  expect(renderer.root.findByProps({ children: '1 / 2' })).toBeDefined();
  act(() => renderer.root.findByProps({ accessibilityLabel: 'Keep minimal' }).props.onPress());
  const selectedFirstRow = renderer.root.findByProps({ accessibilityLabel: 'Keep minimal' });
  expect(selectedFirstRow.props.accessibilityState.checked).toBe(true);
  await act(async () => findByTestID('remote-interaction-step-advance').props.onPress());

  expect(renderer.root.findByProps({ children: 'Checks?' })).toBeDefined();
  expect(renderer.root.findByProps({ children: '2 / 2' })).toBeDefined();
  act(() => renderer.root.findByProps({ accessibilityLabel: 'Unit tests' }).props.onPress());
  const selectedSecondRow = renderer.root.findByProps({ accessibilityLabel: 'Unit tests' });
  expect(selectedSecondRow.props.accessibilityState.checked).toBe(true);

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(findByTestID('interaction-dock-collapsed')).toBeDefined();
  await act(async () => findByTestID('interaction-dock-expand').props.onPress());

  await act(async () => findByTestID('remote-interaction-action-submit').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'submit',
    actionId: 'submit',
    values: {
      q1: { selected: ['minimal'] },
      q2: { selected: ['tests'] },
    },
  });
});

it('renders boolean switch and compact segmented select inside elicitation form', async () => {
  const test = fixture();
  const elicitationForm: InteractionForm = {
    version: 1,
    formType: 'elicitation',
    title: 'Publish settings',
    subtitle: 'Complete fields below',
    dismissActionId: 'cancel',
    actions: [
      { id: 'cancel', label: 'Cancel', tone: 'secondary', submitMode: 'always', isDismiss: true },
      { id: 'accept', label: 'Accept', tone: 'primary', submitMode: 'validate-required' },
    ],
    fields: [
      { id: 'branch', label: 'Branch', kind: 'text', required: true, defaultValue: 'main' },
      {
        id: 'env',
        label: 'Environment',
        kind: 'select',
        multiple: false,
        defaultValue: 'staging',
        options: [
          { value: 'preview', label: 'Preview' },
          { value: 'staging', label: 'Staging' },
          { value: 'prod', label: 'Prod' },
        ],
      },
      { id: 'draft', label: 'Draft PR', kind: 'boolean', defaultValue: false },
    ],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: elicitationForm });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      kind: 'question',
      hasForm: true,
    })),
  });
  await renderHost(test);

  expect(renderer.root.findByProps({ children: 'Publish settings' })).toBeDefined();
  expect(renderer.root.findAllByProps({ children: 'Complete fields below' })).toHaveLength(0);
  const branchInput = findByTestID('remote-interaction-field-branch').findByType(TextInput);
  expect(branchInput.props.value).toBe('main');
  expect(StyleSheet.flatten(branchInput.props.style)?.textAlign).not.toBe('right');

  act(() => renderer.root.findByType(Switch).props.onValueChange(true));
  const group = renderer.root.findByType(RadioGroup);
  expect(group.props.value).toBe('staging');
  expect(group.props.allowDeselect).toBe(true);
  act(() => group.props.onValueChange(undefined));
  expect(group.props.value).toBeUndefined();
  const prod = group.findByProps({ accessibilityLabel: 'Prod' });
  act(() => group.props.onValueChange(prod.props.value));
  await act(async () => findByTestID('remote-interaction-action-accept').props.onPress());

  expect(test.respond).toHaveBeenCalledWith({
    kind: 'submit',
    actionId: 'accept',
    values: {
      branch: 'main',
      env: 'prod',
      draft: true,
    },
  });
});

it('keeps the child question step and typed answers while both observations refresh', async () => {
  const parent = fixture();
  const child = fixture();
  mockChildSnapshot = {
    ...child.snapshot,
    interactions: [
      {
        ...child.snapshot.interactions[0],
        kind: 'question',
        input: {
          kind: 'inline',
          value: {
            kind: 'user-question',
            question: {
              questions: [
                { id: 'format', question: 'Format?', selection: 'single', options: [] },
                { id: 'notes', question: 'Notes?', selection: 'single', options: [] },
              ],
            },
          },
        },
      },
    ],
  };
  const show = async (freshness: ConversationSnapshot['freshness']) => {
    parent.update({ ...parent.snapshot, freshness, interactions: [] });
    await renderHost(parent, 'parent', false, undefined, LocalInteractionHost);
  };
  await show({ state: 'current' });
  act(() => findByTestID('user-question-custom').props.onChangeText('Markdown'));
  act(() => findByTestID('user-question-action').props.onPress());
  act(() => findByTestID('user-question-custom').props.onChangeText('Keep this draft'));
  await show({ state: 'loading' });
  expect(findByTestID('user-question-action').props.disabled).toBe(true);
  act(() => findByTestID('user-question-action').props.onPress());
  expect(child.respond).not.toHaveBeenCalled();
  mockChildSnapshot = { ...mockChildSnapshot, freshness: { state: 'loading' } };
  await show({ state: 'current' });
  expect(findByTestID('user-question-action').props.disabled).toBe(true);
  mockChildSnapshot = { ...mockChildSnapshot, freshness: { state: 'current' } };
  await show({ state: 'current' });
  expect(findByTestID('user-question-custom').props.value).toBe('Keep this draft');
  expect(findByTestID('user-question-action').props.disabled).toBe(false);
  await act(async () => {
    findByTestID('user-question-action').props.onPress();
    await settle();
  });
  expect(child.respond).toHaveBeenCalledWith({
    kind: 'user-answer',
    answer: {
      answers: [
        expect.objectContaining({ questionId: 'format', text: 'Markdown' }),
        expect.objectContaining({ questionId: 'notes', text: 'Keep this draft' }),
      ],
    },
  });
  expect(parent.respond).not.toHaveBeenCalled();
  expect(composerMountCount).toBe(1);
  await show({ state: 'retired' });
  expect(queryByTestID('user-question-dock')).toHaveLength(0);
});

it('labels a subagent approval dock and collapsed banner with its task description and aggregate pending approval count', async () => {
  const parent = fixture();
  const child = fixture();
  mockOtherPendingApprovalCount = 2;
  mockChildSnapshot = child.snapshot;
  parent.update({ ...parent.snapshot, interactions: [] });
  try {
    await renderHost(parent, 'parent', false, undefined, LocalInteractionHost);
    expect(findByTestID('interaction-dock-subtitle').props.children).toBe('Read notes');
    expect(
      renderer.root.findByProps({ children: 'chat.tool.approval.pendingCount:3' }),
    ).toBeDefined();

    await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
    const collapsed = findByTestID('interaction-dock-collapsed');
    expect(
      collapsed.findAllByProps({
        children: 'chat.interaction.pendingBanner:Read notes · Run shell',
      }).length,
    ).toBeGreaterThan(0);
  } finally {
    mockOtherPendingApprovalCount = 0;
  }
});

it('provides chat image previews for a subagent answer outside the transcript', async () => {
  const answer = { id: mockChild.answerId };
  mockAnswers.mockReturnValueOnce({ answers: new Map([[answer.id, answer]]), isError: false });
  await act(async () => {
    renderer = create(<SubagentDetail task={mockChild} onClose={jest.fn()} onStop={jest.fn()} />);
  });
  const content = renderer.root.findByType(MessageContentProvider);
  expect(content.findByType(AssistantMessage).props.message).toBe(answer);
});

it('offers a single stop while awaiting input and keeps the task open on failure', async () => {
  const onClose = jest.fn();
  const onStop = jest.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined);
  await act(async () => {
    renderer = create(<SubagentDetail task={mockChild} onClose={onClose} onStop={onStop} />);
  });
  expect(findPressableByTestID('subagent-respond')).toBeDefined();
  await act(async () => {
    const press = findPressableByTestID('subagent-stop').props.onPress;
    press();
    press();
    await settle();
  });
  expect(onStop).toHaveBeenCalledTimes(1);
  expect(findByTestID('subagent-stop-error')).toBeDefined();
  expect(findPressableByTestID('subagent-respond')).toBeDefined();
  await act(async () => {
    findPressableByTestID('subagent-stop').props.onPress();
    await settle();
  });
  expect(onStop).toHaveBeenCalledTimes(2);
  expect(queryByTestID('subagent-stop-error')).toHaveLength(0);
  expect(queryByTestID('subagent-respond')).toHaveLength(0);
  expect(findByTestID('subagent-stop').props.disabled).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});

it('allows stopping queued work before a private answer exists', async () => {
  const onStop = jest.fn().mockResolvedValue(undefined);
  const task = { ...mockChild, state: 'queued' as const, hasAnswer: false };
  await act(async () => {
    renderer = create(<SubagentDetail task={task} onClose={jest.fn()} onStop={onStop} />);
  });
  expect(queryByTestID('subagent-respond')).toHaveLength(0);
  await act(async () => {
    findPressableByTestID('subagent-stop').props.onPress();
    await settle();
  });
  expect(onStop).toHaveBeenCalledTimes(1);
});

it.each(['failed', 'stopped'] as const)(
  'shows %s before admission without loading a missing chat',
  async (state) => {
    const task = { ...mockChild, state, hasAnswer: false };
    await act(async () => {
      renderer = create(<SubagentDetail task={task} onClose={jest.fn()} onStop={jest.fn()} />);
    });
    expect(queryByTestID('subagent-stop')).toHaveLength(0);
    expect(mockAnswers).toHaveBeenLastCalledWith(undefined);
    expect(findByTestID('empty')).toBeDefined();
    expect(queryByTestID('interaction-error-state')).toHaveLength(0);
    await act(async () => {
      renderer.update(
        <SubagentDetail
          task={{ ...task, hasAnswer: true }}
          onClose={jest.fn()}
          onStop={jest.fn()}
        />,
      );
    });
    expect(mockAnswers).toHaveBeenLastCalledWith(task.id);
    expect(findByTestID('interaction-retry-action')).toBeDefined();
  },
);

it('keeps trailing question drafts while a priority local approval takes over and unlocks once cleared', async () => {
  const test = fixture();
  const localQuestion = {
    ...test.snapshot.interactions[0],
    id: 'question',
    kind: 'question' as const,
    input: {
      kind: 'inline' as const,
      value: {
        kind: 'user-question' as const,
        question: {
          questions: [
            { id: 'notes', question: 'Notes?', selection: 'single' as const, options: [] },
          ],
        },
      },
    },
  };
  test.update({ ...test.snapshot, interactions: [localQuestion] });
  await renderHost(test);

  expect(findByTestID('user-question-dock')).toBeDefined();
  act(() => findByTestID('user-question-custom').props.onChangeText('Keep this note'));

  const healthRespond = jest.fn(async () => ({ state: 'applied' as const, value: undefined }));
  const healthApproval = {
    ...test.snapshot.interactions[0],
    id: 'health',
    kind: 'decision' as const,
    toolName: 'health_data',
    healthDataSharing: { providerId: 'model-provider' },
    input: {
      kind: 'inline' as const,
      value: { kind: 'json' as const, complete: true as const, value: {} },
    },
    respond: { availability: { state: 'enabled' as const }, execute: healthRespond },
  };
  mockRecipientQuery.mockReturnValue({
    data: { name: 'Cherry Cloud' },
    isPending: false,
    refetch: jest.fn(),
  });
  test.update({ ...test.snapshot, interactions: [healthApproval, localQuestion] });
  await renderHost(test);

  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(queryByTestID('user-question-dock')).toHaveLength(0);
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(healthRespond).toHaveBeenCalledWith({ kind: 'deny' });

  test.update({ ...test.snapshot, interactions: [localQuestion] });
  await renderHost(test);
  expect(findByTestID('user-question-dock')).toBeDefined();
  expect(findByTestID('user-question-custom').props.value).toBe('Keep this note');
});

it('handles action-scoped notices, retryable deferred errors, and re-opens rejected dismissals', async () => {
  const test = fixture();
  const form: InteractionForm = {
    version: 1,
    formType: 'approval',
    title: 'Allow?',
    dismissActionId: 'cancel',
    notices: [
      { tone: 'info', text: 'Global info notice' },
      { tone: 'warning', text: 'Applies to future sessions', actionId: 'allow-always' },
    ],
    actions: [
      { id: 'allow-once', label: 'Allow once', tone: 'primary', submitMode: 'always' },
      { id: 'allow-always', label: 'Always allow', tone: 'secondary', submitMode: 'always' },
      { id: 'cancel', label: 'Cancel', tone: 'destructive', submitMode: 'always', isDismiss: true },
    ],
    fields: [{ id: 'scope', label: 'Scope', kind: 'text', defaultValue: 'workspace' }],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form });
  test.respond.mockResolvedValueOnce({ state: 'rejected', failure: { code: 'conflict' } } as never);
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);

  expect(findByTestID('remote-interaction-notice')).toBeDefined();
  const alwaysBtn = findByTestID('remote-interaction-action-allow-always');
  expect(
    alwaysBtn.parent?.findAllByProps({ children: 'Applies to future sessions' }).length,
  ).toBeGreaterThan(0);

  await act(async () => findByTestID('remote-interaction-action-cancel').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'submit',
    actionId: 'cancel',
    values: { scope: 'workspace' },
  });
  expect(findByTestID('remote-interaction-sheet')).toBeDefined();

  // Pending dismissal restores the composer immediately even before the remote ack settles.
  let resolveDismiss!: (value: { state: 'pending'; operationId: never }) => void;
  test.respond.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveDismiss = resolve;
      }),
  );
  await act(async () => findByTestID('remote-interaction-action-cancel').props.onPress());
  expect(queryByTestID('remote-interaction-sheet')).toHaveLength(0);
  expect(renderer.root.findAllByType(ComposerMarker)).toHaveLength(1);
  await act(async () => resolveDismiss({ state: 'pending', operationId: 'command' as never }));
});

it('keeps composer mounted and syncs expanded dock height to transcript clearance', async () => {
  const test = fixture();
  const initialInteractions = test.snapshot.interactions;
  test.update({ ...test.snapshot, interactions: [] });
  const onHeightChange = jest.fn();
  mockComposerExpansion.state.isExpanded = true;

  await renderHost(test, 'session-1', false, onHeightChange);
  expect(composerMountCount).toBe(1);

  act(() => findByTestID('composer-dock').props.onHeightChange(84));
  expect(onHeightChange).toHaveBeenLastCalledWith(84);

  test.update({ ...test.snapshot, interactions: initialInteractions });
  await renderHost(test, 'session-1', false, onHeightChange);

  expect(composerMountCount).toBe(1);
  expect(mockComposerExpansion.actions.collapse).toHaveBeenCalledTimes(1);
  const measuredWrapper = findHostByTestID('tool-approval-dock').findAll(
    (node) => typeof node.props.onLayout === 'function',
  )[0];
  act(() => measuredWrapper.props.onLayout({ nativeEvent: { layout: { height: 312 } } }));
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(312);
  expect(onHeightChange).toHaveBeenLastCalledWith(312);

  // Late compact composer layout while hidden must not shrink the dock clearance.
  act(() => findByTestID('composer-dock').props.onHeightChange(84));
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(312);
  expect(onHeightChange).toHaveBeenLastCalledWith(312);

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(84);
  expect(onHeightChange).toHaveBeenLastCalledWith(84);
  const slot = findHostByTestID('interaction-dock-composer-slot');
  expect(slot.props.accessibilityElementsHidden).toBe(false);
  expect(slot.props.pointerEvents).toBe('box-none');
  expect(StyleSheet.flatten(slot.props.style)).toMatchObject({ opacity: 1 });
  expect(composerMountCount).toBe(1);
});

it('ignores expanded composer height samples and keeps compactDockHeight unchanged across composer collapse', async () => {
  const test = fixture();
  test.update({ ...test.snapshot, interactions: [] });
  const onHeightChange = jest.fn();

  await renderHost(test, 'session-1', false, onHeightChange);
  act(() => findByTestID('composer-dock').props.onHeightChange(84));
  mockComposerExpansion.meta.compactDockHeight.set(84);
  expect(onHeightChange).toHaveBeenLastCalledWith(84);

  // Composer opens full-screen expansion and reports an expanded dock height (620).
  mockComposerExpansion.state = { isExpanded: true, isPresented: true };
  await renderHost(test, 'session-1', false, onHeightChange);
  act(() => findByTestID('composer-dock').props.onHeightChange(620));
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(84);
  expect(onHeightChange).not.toHaveBeenCalledWith(620);

  // Mid-collapse (isExpanded=false, isPresented=true) and settled collapse keep compact height 84.
  mockComposerExpansion.state = { isExpanded: false, isPresented: true };
  await renderHost(test, 'session-1', false, onHeightChange);
  act(() => findByTestID('composer-dock').props.onHeightChange(620));
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(84);
  expect(onHeightChange).not.toHaveBeenCalledWith(620);

  mockComposerExpansion.state = { isExpanded: false, isPresented: false };
  await renderHost(test, 'session-1', false, onHeightChange);
  expect(mockComposerExpansion.meta.compactDockHeight.get()).toBe(84);
});

it('unblocks the local composer when approval is collapsed and blocks it again on expand', async () => {
  const test = fixture();
  await renderHost(test);
  const slot = () => findHostByTestID('interaction-dock-composer-slot').props;
  expect(slot()).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(test.snapshot.interactions[0].state).toBe('pending');
  expect(slot()).toMatchObject({ pointerEvents: 'box-none', accessibilityElementsHidden: false });
  expect(composerMountCount).toBe(1);

  await act(async () => findByTestID('interaction-dock-expand').props.onPress());
  expect(slot()).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
  expect(composerMountCount).toBe(1);
});

it('renders segmented yes/no controls for required boolean fields without defaultValue', async () => {
  const test = fixture();
  const form: InteractionForm = {
    version: 1,
    formType: 'elicitation',
    title: 'Confirm flag',
    actions: [{ id: 'submit', label: 'Submit', tone: 'primary', submitMode: 'validate-required' }],
    fields: [{ id: 'confirm', label: 'Proceed?', kind: 'boolean', required: true }],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);

  expect(renderer.root.findAllByType(Switch)).toHaveLength(0);
  await act(async () => findByTestID('remote-interaction-action-submit').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();
  expect(renderer.root.findByProps({ children: 'remoteAgent.form.required' })).toBeDefined();

  const group = renderer.root.findByType(RadioGroup);
  expect(group.props.value).toBeUndefined();
  const no = group.findByProps({ accessibilityLabel: 'Proceed? · remoteAgent.form.no' });
  act(() => group.props.onValueChange(no.props.value));
  await act(async () => findByTestID('remote-interaction-action-submit').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'submit',
    actionId: 'submit',
    values: { confirm: false },
  });
});

it('unmounts settled remote forms even while a trailing non-form interaction stays pending', async () => {
  const test = fixture();
  const approvalWithReason: InteractionForm = {
    version: 1,
    formType: 'local-permission',
    title: 'Allow?',
    dismissActionId: 'deny',
    actions: [
      { id: 'deny', label: 'Deny', tone: 'destructive', submitMode: 'always', isDismiss: true },
    ],
    fields: [{ id: 'reason', label: 'Reason', kind: 'text', collapsible: true }],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: approvalWithReason });
  const formInteraction = { ...test.snapshot.interactions[0], hasForm: true };
  const localQuestion = {
    ...test.snapshot.interactions[0],
    id: 'question',
    kind: 'question' as const,
    input: {
      kind: 'inline' as const,
      value: {
        kind: 'user-question' as const,
        question: {
          questions: [
            { id: 'notes', question: 'Notes?', selection: 'single' as const, options: [] },
          ],
        },
      },
    },
  };
  test.update({ ...test.snapshot, interactions: [formInteraction, localQuestion] });
  await renderHost(test);

  act(() => findByTestID('remote-interaction-field-reason').props.onChangeText('Transient draft'));
  expect(findByTestID('remote-interaction-field-reason').props.value).toBe('Transient draft');

  test.update({ ...test.snapshot, interactions: [localQuestion] });
  await renderHost(test);
  expect(findByTestID('user-question-dock')).toBeDefined();

  test.update({ ...test.snapshot, interactions: [formInteraction] });
  await renderHost(test);
  expect(findByTestID('remote-interaction-field-reason').props.value).toBe('');
});

it('renders question descriptions and avoids duplicating dismiss actions when no action is primary', async () => {
  const test = fixture();
  const questionForm: InteractionForm = {
    version: 1,
    formType: 'question',
    title: 'Question',
    dismissActionId: 'cancel',
    actions: [
      { id: 'submit', label: 'Submit', tone: 'secondary', submitMode: 'validate-required' },
      {
        id: 'cancel',
        label: 'Cancel',
        tone: 'destructive',
        submitMode: 'always',
        isDismiss: true,
      },
    ],
    fields: [
      {
        id: 'q1',
        label: 'Pick target',
        description: 'Choose deployment target',
        kind: 'select',
        multiple: false,
        options: [{ value: 'a', label: 'Alpha' }],
      },
    ],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: questionForm });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      kind: 'question',
      hasForm: true,
    })),
  });
  await renderHost(test);

  expect(renderer.root.findByProps({ children: 'Choose deployment target' })).toBeDefined();
  expect(queryHostByTestID('remote-interaction-action-cancel')).toHaveLength(1);
  expect(findHostByTestID('remote-interaction-action-submit')).toBeDefined();
});

it('hides the floating nav dock while an expanded interaction dock owns the bottom edge', async () => {
  const onComposerHiddenChange = jest.fn();
  const unregisterHideDock = jest.fn();
  const registerHideDock = jest.fn(() => unregisterHideDock);
  const navigationActions = { registerHideDock } as unknown as NavigationShellActions;
  const test = fixture();
  const pendingInteractions = test.snapshot.interactions;
  test.update({ ...test.snapshot, interactions: [] });

  const renderWithNavShell = async (isSheet = false, sessionId = 'session-1') => {
    await act(async () => {
      const tree = (
        <NavigationShellActionsContext value={navigationActions}>
          <QueryClientProvider client={queryClient}>
            <ConversationInteractionHost
              composerDockProps={{ layoutMode: 'expandable-overlay' }}
              onComposerHiddenChange={onComposerHiddenChange}
              isSheet={isSheet}
              sessionId={sessionId}
              snapshot={test.snapshot}
            >
              <ComposerMarker />
            </ConversationInteractionHost>
          </QueryClientProvider>
        </NavigationShellActionsContext>
      );
      if (renderer) renderer.update(tree);
      else renderer = create(tree);
      await settle();
    });
    await act(settle);
  };

  await renderWithNavShell();
  expect(registerHideDock).not.toHaveBeenCalled();

  test.update({ ...test.snapshot, interactions: pendingInteractions });
  await renderWithNavShell();
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(onComposerHiddenChange).toHaveBeenLastCalledWith(true);
  expect(registerHideDock).toHaveBeenCalledTimes(1);
  expect(unregisterHideDock).not.toHaveBeenCalled();

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(onComposerHiddenChange).toHaveBeenLastCalledWith(false);
  expect(unregisterHideDock).toHaveBeenCalledTimes(1);

  await act(async () => findByTestID('interaction-dock-expand').props.onPress());
  expect(registerHideDock).toHaveBeenCalledTimes(2);
  expect(unregisterHideDock).toHaveBeenCalledTimes(1);

  await renderWithNavShell(true);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(registerHideDock).toHaveBeenCalledTimes(2);
  expect(unregisterHideDock).toHaveBeenCalledTimes(2);

  await renderWithNavShell(false);
  expect(registerHideDock).toHaveBeenCalledTimes(3);

  const localQuestion = {
    ...pendingInteractions[0],
    id: 'question',
    kind: 'question' as const,
    input: {
      kind: 'inline' as const,
      value: {
        kind: 'user-question' as const,
        question: {
          questions: [
            {
              id: 'budget',
              question: 'Budget?',
              selection: 'single' as const,
              options: [{ id: 'opt-1', label: 'Option 1' }],
            },
          ],
        },
      },
    },
  };
  test.update({ ...test.snapshot, interactions: [localQuestion] });
  await renderWithNavShell(false);
  expect(findByTestID('user-question-dock')).toBeDefined();
  expect(registerHideDock).toHaveBeenCalledTimes(3);
  expect(unregisterHideDock).toHaveBeenCalledTimes(2);

  test.update({ ...test.snapshot, interactions: [] });
  await renderWithNavShell(false, 'session-2');
  expect(unregisterHideDock).toHaveBeenCalledTimes(3);
});

it('keeps collapsed banner visible with a fallback title during cached freshness when form title is empty', async () => {
  const test = fixture();
  const untitledForm: InteractionForm = {
    version: 1,
    formType: 'approval',
    title: '   ',
    actions: [{ id: 'allow', label: 'Allow', tone: 'primary', submitMode: 'always' }],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form: untitledForm });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, title: '', hasForm: true })),
  });
  await renderHost(test);
  expect(findByTestID('remote-interaction-sheet')).toBeDefined();

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(findByTestID('interaction-dock-collapsed')).toBeDefined();
  expect(
    findByTestID('interaction-dock-collapsed').findAllByProps({
      children: 'chat.interaction.pendingBanner:remoteAgent.awaitingApproval',
    }).length,
  ).toBeGreaterThan(0);

  // Brief network flicker keeps the collapsed recovery bar visible.
  test.update({
    ...test.snapshot,
    freshness: { state: 'cached', reason: 'refreshing' },
  });
  await renderHost(test);
  expect(findByTestID('interaction-dock-collapsed')).toBeDefined();
});

it('renders retryable fallback error when a hasForm interaction resolves to an unexpected resource kind', async () => {
  const test = fixture();
  test.read.mockResolvedValue({ kind: 'text', text: 'unexpected', complete: true });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);

  expect(findByTestID('interaction-dock-loading')).toBeDefined();
  expect(findByTestID('interaction-error-state')).toBeDefined();
  expect(findByTestID('interaction-retry-action')).toBeDefined();

  const callsBeforeRetry = test.read.mock.calls.length;
  await act(async () => findByTestID('interaction-retry-action').props.onPress());
  expect(test.read.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
});

it('recovers a dismissed remote approval when the queued dismiss command later fails', async () => {
  const test = fixture();
  const form: InteractionForm = {
    version: 1,
    formType: 'approval',
    title: 'Allow shell command?',
    dismissActionId: 'deny',
    actions: [
      { id: 'allow', label: 'Allow', tone: 'primary', submitMode: 'always' },
      { id: 'deny', label: 'Deny', tone: 'destructive', submitMode: 'always', isDismiss: true },
    ],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form });
  test.respond.mockResolvedValueOnce({
    state: 'pending',
    operationId: 'op-dismiss-1' as never,
  });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);
  expect(findByTestID('remote-interaction-sheet')).toBeDefined();

  await act(async () => findByTestID('remote-interaction-action-deny').props.onPress());
  expect(queryByTestID('remote-interaction-sheet')).toHaveLength(0);

  // Queued dismiss fails later while the interaction stays pending with the same key.
  test.update({
    ...test.snapshot,
    failedInteractionResponses: { decision: 'op-dismiss-1' },
  } as ConversationSnapshot);
  await renderHost(test);

  expect(findByTestID('remote-interaction-sheet')).toBeDefined();
  expect(mockToast).toHaveBeenCalledWith({ label: 'chat.question.failed', variant: 'danger' });
});

it('consumes the last response failure before releasing an idle overlay', async () => {
  const test = fixture();
  const initial = test.snapshot;
  await renderHost(test);
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(mockToast).not.toHaveBeenCalled();

  test.update({
    ...initial,
    interactions: [],
    failedInteractionResponses: { decision: 'command' },
  } as ConversationSnapshot);
  await renderHost(test);
  await renderHost(test);
  expect(mockToast).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith({ label: 'chat.tool.approval.failed', variant: 'danger' });
  expect(queryByTestID('interaction-dock-collapsed')).toHaveLength(0);

  test.update(initial);
  await renderHost(test);
  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(composerMountCount).toBe(1);
});

it('shows failure toast when a queued non-dismiss remote approval later settles as rejected (M-B11)', async () => {
  const test = fixture();
  const form: InteractionForm = {
    version: 1,
    formType: 'approval',
    title: 'Allow shell command?',
    dismissActionId: 'deny',
    actions: [
      { id: 'allow', label: 'Allow command --force', tone: 'primary', submitMode: 'always' },
      { id: 'deny', label: 'Deny', tone: 'destructive', submitMode: 'always', isDismiss: true },
    ],
  };
  test.read.mockResolvedValue({ kind: 'interaction-form', form });
  test.respond.mockResolvedValueOnce({
    state: 'pending',
    operationId: 'op-allow-1' as never,
  });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await renderHost(test);

  // Stacked approval pills allow 2-line wrapping so distinguishing suffixes stay visible (M-B14).
  const allowLabel = findByTestID('remote-interaction-action-allow').findByProps({
    children: 'Allow command --force',
  });
  expect(allowLabel.props.numberOfLines).toBe(2);

  await act(async () => findByTestID('remote-interaction-action-allow').props.onPress());
  expect(mockToast).not.toHaveBeenCalled();

  test.update({
    ...test.snapshot,
    failedInteractionResponses: { decision: 'op-allow-1' },
  } as ConversationSnapshot);
  await renderHost(test);

  expect(mockToast).toHaveBeenCalledWith({ label: 'chat.question.failed', variant: 'danger' });
});

it('defaults an unloaded cached interaction to collapsed and keeps the fallback card collapsible (M-B5)', async () => {
  const test = fixture();
  test.read.mockImplementation(() => new Promise(() => {}));
  test.update({
    ...test.snapshot,
    freshness: { state: 'cached', reason: 'offline' },
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      hasForm: true,
      respond: { availability: { state: 'disabled', reason: 'offline' }, execute: test.respond },
    })),
  });
  await renderHost(test);

  // Composer slot (containing reconnect controls) stays visible and interactive while offline.
  expect(queryByTestID('interaction-dock-loading')).toHaveLength(0);
  expect(findByTestID('interaction-dock-collapsed')).toBeDefined();
  const slot = findHostByTestID('interaction-dock-composer-slot');
  expect(slot.props.pointerEvents).toBe('box-none');

  // Expanding shows the fallback loading card, which remains collapsible.
  await act(async () => findByTestID('interaction-dock-expand').props.onPress());
  expect(findByTestID('interaction-dock-loading')).toBeDefined();
  expect(findByTestID('interaction-dock-collapse')).toBeDefined();

  await act(async () => findByTestID('interaction-dock-collapse').props.onPress());
  expect(queryByTestID('interaction-dock-loading')).toHaveLength(0);
  expect(findByTestID('interaction-dock-collapsed')).toBeDefined();
});

it('submits a mixed local control batch through the existing question response', async () => {
  const test = fixture();
  const base = { selection: 'single' as const, options: [] };
  const questions = [
    {
      ...base,
      id: 'days',
      question: 'Days',
      control: { kind: 'slider' as const, min: 1, max: 14 },
    },
    {
      ...base,
      id: 'guests',
      question: 'Guests',
      control: { kind: 'integer' as const, min: 1, max: 1000000 },
    },
    { ...base, id: 'extras', question: 'Extras', control: { kind: 'switch' as const } },
  ];
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0],
        id: 'plan',
        kind: 'question',
        input: { kind: 'inline', value: { kind: 'user-question', question: { questions } } },
      },
    ],
  });
  await renderHost(test);
  const advance = () => findByTestID('user-question-action').props.onPress();
  act(() => renderer.root.findByType('Slider').props.onValueChange(7));
  act(advance);
  const integer = () => renderer.root.findByType(TextInput).props;
  act(() => integer().onChangeText('10000000'.slice(0, integer().maxLength)));
  expect(integer().value).toBe('10000000');
  expect(findByTestID('user-question-action').props.disabled).toBe(true);
  act(() => integer().onChangeText('1000001'));
  expect(findByTestID('user-question-action').props.disabled).toBe(true);
  act(() => integer().onChangeText('2'));
  act(advance);
  act(() => findByTestID('interaction-switch').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();
  await act(async () => advance());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'user-answer',
    answer: {
      answers: [
        { questionId: 'days', text: '7', selectedOptionIds: [], skipped: false },
        { questionId: 'guests', text: '2', selectedOptionIds: [], skipped: false },
        { questionId: 'extras', text: 'true', selectedOptionIds: [], skipped: false },
      ],
    },
  });
});

it('renders desktop dispatch approval in LocalApprovalDock preview strip without raw fallback IDs', async () => {
  const test = fixture();
  test.read.mockResolvedValue({
    kind: 'json',
    complete: true,
    value: {
      connectionId: 'conn-uuid-1',
      connectionName: 'Mac Studio',
      agentId: 'agent-uuid-1',
      agentName: 'agent-uuid-1',
      workspace: { kind: 'registered', id: 'ws-uuid-1' },
      workspaceName: 'cherry-studio-app',
      title: 'Fix task card style',
      text: 'Update the desktop dispatch card and quick bar.',
      textCharLength: 46,
      attachments: [],
    },
  });
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0],
        toolName: 'desktop_dispatch_task',
        title: 'Dispatch task to desktop',
      },
    ],
  });
  await renderHost(test);

  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(findByTestID('tool-approval-preview')).toBeDefined();
  expect(
    renderer.root.findByProps({
      children: 'Mac Studio › desktopDispatch.approval.unverifiedTarget · Fix task card style',
    }),
  ).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.label).toBe(
    'desktopDispatch.approval.confirm',
  );
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({ kind: 'approve' });
});

it('does not leak raw desktop dispatch arguments in LocalApprovalDock when approval payload is invalid', async () => {
  const test = fixture();
  test.read.mockResolvedValue({
    kind: 'json',
    complete: true,
    value: {
      connection_id: 'conn-raw-1',
      agent_id: 'agent-raw-1',
      title: '   ',
    },
  });
  test.update({
    ...test.snapshot,
    interactions: [
      {
        ...test.snapshot.interactions[0],
        toolName: 'desktop_dispatch_task',
        title: 'Dispatch task to desktop',
      },
    ],
  });
  await renderHost(test);

  expect(findByTestID('tool-approval-dock')).toBeDefined();
  expect(queryByTestID('tool-approval-preview')).toHaveLength(0);
  expect(
    renderer.root.findByProps({ children: 'remoteAgent.interactionUnavailable' }),
  ).toBeDefined();
  expect(findByTestID('tool-approval-approve').props.disabled).toBe(true);
  expect(findByTestID('tool-approval-deny').props.disabled).toBe(false);
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond).not.toHaveBeenCalled();
  await act(async () => findByTestID('tool-approval-deny').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({ kind: 'deny' });
});

it('shows every confirmed change without transport fields and keeps the original approval command', async () => {
  const test = fixture();
  const interaction = test.snapshot.interactions[0]!;
  test.update({
    ...test.snapshot,
    interactions: [{ ...interaction, toolName: 'settings_update' }],
  });
  test.read.mockResolvedValue({
    kind: 'json',
    complete: true,
    value: {
      from: { theme: 'system', keep_screen_on: true },
      to: { theme: 'light', keep_screen_on: false },
      changed: ['theme', 'keep_screen_on'],
      existing_session_models_changed: false,
    },
  });
  await renderHost(test);
  const rendered = JSON.stringify(renderer.toJSON());
  expect(rendered).toContain('settings.options.theme.system → settings.options.theme.light');
  expect(rendered).toContain('chat.interactive.on → chat.interactive.off');
  expect(rendered).not.toContain('existing_session_models_changed');
  await act(async () => findByTestID('tool-approval-approve').props.onPress());
  expect(test.respond.mock.calls).toEqual([[{ kind: 'approve' }]]);
});

it('keeps ordinary web key setup to a single privacy line', async () => {
  mockSetup.inspect.mockResolvedValue({
    type: 'plugin',
    entry: {
      id: 'amap',
      icon: 'amap',
      links: { credentials: 'https://example.com' },
      authMethods: [
        {
          id: 'api_key',
          kind: 'credentials',
          requiresDisconnect: true,
          fields: [{ id: 'key', secret: true, maxLength: 4096 }],
        },
      ],
    },
  });
  await renderHost(connectionFixture('plugin'));
  expect(findByTestID('plugin-field-key').props.type).toBe('password');
  expect(queryHostByTestID('plugin-connection-details')).toHaveLength(0);
  const rendered = JSON.stringify(renderer.toJSON());
  expect(rendered).toContain('chat.connection.private');
  expect(rendered).not.toContain('plugins.privacy');
  expect(rendered).not.toContain('plugins.catalog.amap.authMethods.api_key.summary');
});

it('renders LaTeX math in LocalQuestionDock title, description, and numbered options while submitting answers', async () => {
  const test = fixture();
  const mathQuestion = {
    ...test.snapshot.interactions[0],
    id: 'math-q',
    kind: 'question' as const,
    input: {
      kind: 'inline' as const,
      value: {
        kind: 'user-question' as const,
        question: {
          questions: [
            {
              id: 'q1',
              question: String.raw`求 $\frac{1}{2}$ 的值`,
              description: String.raw`提示：$\cos(\alpha+\beta)$`,
              selection: 'single' as const,
              options: [
                {
                  id: 'a',
                  label: String.raw`- $\frac{1}{2}$`,
                  description: String.raw`$\sqrt{2}$`,
                },
                { id: 'b', label: '$1$' },
              ],
            },
          ],
        },
      },
    },
  };
  test.update({ ...test.snapshot, interactions: [mathQuestion] });
  await renderHost(test);

  expect(findByTestID('user-question-dock')).toBeDefined();
  expect(renderer.root.findByProps({ markdown: String.raw`求 $\frac{1}{2}$ 的值` })).toBeDefined();
  expect(
    renderer.root.findByProps({ markdown: String.raw`提示：$\cos(\alpha+\beta)$` }),
  ).toBeDefined();

  const optionRow = renderer.root.findByProps({ accessibilityLabel: String.raw`- $\frac{1}{2}$` });
  expect(optionRow.props.accessibilityHint).toBe(String.raw`$\sqrt{2}$`);
  expect(renderer.root.findByProps({ markdown: String.raw`\- $\frac{1}{2}$` })).toBeDefined();

  act(() => optionRow.props.onPress());
  await act(async () => findByTestID('user-question-action').props.onPress());
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'user-answer',
    answer: {
      answers: [
        {
          questionId: 'q1',
          selectedOptionIds: ['a'],
          skipped: false,
          text: '',
        },
      ],
    },
  });
});
