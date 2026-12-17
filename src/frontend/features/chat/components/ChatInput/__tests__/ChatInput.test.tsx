import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { type ReactNode, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ComposerSendPayload } from '@/frontend/components/Composer';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import type { ChatInputReasoningEffort } from '@/frontend/components/Composer/utils/chatInputReasoning';
import type { PaintingInputSubmission } from '@/frontend/components/PaintingInput';
import { PolicyScope } from '@/frontend/components/Policy';
import { AgentProtocolError, type QuoteFields } from '@/shared/contracts/agent';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import type { AgentSessionEntity } from '@/shared/data/api/schemas/agentSessions';
import { agentPolicy } from '@/shared/data/managedPolicy';
import type { AgentMode } from '@/shared/data/types/agent';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { ChatSubscriptionModelChoice } from '../../../chatSubscriptionRecovery';
import type { ChatEditingTarget } from '../../../context/ChatEditingProvider';
import { createQuoteMention, readQuoteMentions } from '../../../quotes/quoteMentions';
import { ChatInput } from '../ChatInput';
import { ChatInputSshSheet } from '../components/ChatInputSsh';
import { createPluginMentionUrl } from '../utils/pluginMentions';
import { createSelectionMention } from '../utils/selectionMentions';
import { createSkillMentionUrl } from '../utils/skillMentions';
import { createSshMention } from '../utils/sshMentions';
let mockEditing: ChatEditingTarget | null = null;
let mockDraft = '';
let mockReasoningEfforts: ChatInputReasoningEffort[] = [];
const mockSelectReasoningEffort = jest.fn();
const mockEditMessage = jest.fn();
const mockSaveMessageEdit = jest.fn();
const mockSaveAction = {
  availability: { state: 'enabled' as const },
  execute: mockSaveMessageEdit,
};
const mockToastShow = jest.fn();
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);

jest.mock('@cherrystudio/ui/components', () => ({
  BrandAvatar: {
    Tile: (props: object) => jest.requireActual('react').createElement('BrandTile', props),
  },
  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
  useOverlayPickerSheet: jest.requireActual('@cherrystudio/ui/components').useOverlayPickerSheet,

  Composer: {
    EditingBanner: jest.requireActual('@test/cherry-ui/composer-accessories').ComposerEditingBanner,
    Clear: jest.requireActual('@test/cherry-ui/composer-accessories').ComposerClear,
    IconStack: jest.requireActual('@test/cherry-ui/composer-accessories').ComposerIconStack,
  },
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
  BottomSheet: ({ children }: { children?: ReactNode }) => children,
  Button: (props: object) => jest.requireActual('react').createElement('Button', props),
  Dialog: (props: object) => jest.requireActual('react').createElement('Dialog', props),
  Surface: ({ children, ...props }: { children?: ReactNode }) =>
    jest.requireActual('react').createElement('Surface', props, children),
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('../hooks/useChatEditDraft', () => ({
  useChatEditDraft: () => ({
    editing: mockEditing,
    cancelEdit: jest.fn(),
    submitEdit: (
      _text: string,
      _isBusy: boolean,
      send: (messageId: string) => Promise<void>,
      _options?: { saveOnly?: boolean },
    ) => send(mockEditing!.messageId),
  }),
}));

let mockImageMode = false;
let mockFields: QuoteFields;
let mockAgentModel: UniqueModelId | null | undefined;
let mockAgentMode: AgentMode = 'standard';
let mockDefaultWorkspaceFolderId: string | null;
let mockHasLoadedCatalog = false;
let mockSubscriptionCloud: CloudState | undefined;
const mockCloudProviderId = CLOUD_PROVIDER_ID;
let mockCatalogModels = new Set<string>(['p::m']);
let mockSession: Pick<AgentSessionEntity, 'model' | 'updatedAt'>;
const mockUpdateAgentSession = jest.fn(
  async (_id: string, patch: Pick<AgentSessionEntity, 'model'>) => ({
    ...mockSession,
    ...patch,
    updatedAt: '2026-11-18T00:00:00.001Z',
  }),
);
let mockPickerApi: {
  replyModels: readonly UniqueModelId[] | null;
  selectedModelId: UniqueModelId | null;
  selectModel: (modelId: UniqueModelId) => void;
  setReplyModels: (models: readonly UniqueModelId[] | null) => void;
};
const mockFinish = jest.fn();
const mockCapture = jest.fn(() => ({ fields: mockFields, finish: mockFinish }));
const mockQuoteActions = { capture: mockCapture, getFields: () => mockFields };
const mockSend = jest.fn();
const mockNoop = jest.fn();
const mockFocusSource = createComposerValue(true);
function FocusObserver({ focused, onLayout }: { focused: boolean; onLayout?: () => void }) {
  useLayoutEffect(() => {
    mockFocusSource.set(focused);
    onLayout?.();
  }, [focused, onLayout]);
  return null;
}
let mockControls = {
  cancel: mockNoop,
  canSend: true as boolean | undefined,
  compactContext: mockNoop,
  editMessage: mockEditMessage,
  isApprovalPending: false,
  isBusy: false,
  sendMessage: mockSend,
};
let mockModelCapabilities: string[] = [];
const mockModelItem = { modelId: 'p::m', model: { id: 'p::m' } };
const mockSshProfile = {
  name: 'Router',
  username: 'operator',
  host: 'router.local',
  port: 22,
  remoteDirectory: '/srv/logs',
  id: '11111111-1111-4111-8111-111111111111',
  revision: '22222222-2222-4222-8222-222222222222',
};
let mockSshProfiles: (typeof mockSshProfile & { isEnabled: boolean; fingerprint?: string })[] = [];
let mockSshTarget: { profile: typeof mockSshProfile } | null = null;
let mockSshClearedContextId: string | undefined;
const mockSshTargetListeners = new Set<() => void>();
let mockSshAvailable = false;
const mockGetRememberedTarget = jest.fn();
const mockDecideRememberedTarget = jest.fn();
const mockSsh = {
  isAvailable: () => mockSshAvailable,
  getTarget: () => mockSshTarget,
  isTargetCleared: (contextId: string) => contextId === mockSshClearedContextId,
  subscribeTargets: (listener: () => void) => {
    mockSshTargetListeners.add(listener);
    return () => {
      mockSshTargetListeners.delete(listener);
    };
  },
  getRememberedTarget: mockGetRememberedTarget,
  decideRememberedTarget: mockDecideRememberedTarget,
};

jest.mock('../../../quotes/ChatQuoteContext', () => ({
  useChatQuoteActions: () => mockQuoteActions,
}));
jest.mock('../../../runtime', () => ({ useAgentChatImageResult: () => undefined }));
jest.mock('@/frontend/data', () => ({
  useApiClient: () => ({}),
  useBackendModule: () => mockSsh,
}));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ setParams: mockNoop }),
  useLocalSearchParams: () => ({}),
  useIsFocused: () =>
    jest
      .requireActual('react')
      .useSyncExternalStore(mockFocusSource.subscribe, mockFocusSource.get),
}));
jest.mock('@/frontend/appShell/navigation', () => ({ useOpenProviderSetup: () => mockNoop }));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  chatReturnToHref: () => '/chat',
  parseChatRoute: () => ({ status: 'empty' }),
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (id?: string) => ({
    agent: {
      id: id ?? 'a',
      mode: mockAgentMode,
      defaultWorkspaceFolderId: mockDefaultWorkspaceFolderId,
      ...(mockAgentModel !== undefined ? { model: mockAgentModel } : {}),
    },
  }),
  useAgentSession: (id?: string) => ({ data: id ? mockSession : undefined }),
  useAgentSessionMutations: () => ({ updateAgentSession: mockUpdateAgentSession }),
}));
jest.mock('@/frontend/hooks/plugin', () => ({
  usePluginCatalog: () => ({}),
  usePluginConnections: () => ({}),
}));
jest.mock('@/frontend/hooks/ssh', () => ({
  ...jest.requireActual('@/frontend/hooks/ssh'),
  sshErrorLabel: () => 'ssh.error.connection',
  useSshAction: () => ({ busy: false }),
  useSshProfiles: () => ({ data: mockSshProfiles }),
}));
jest.mock('@/frontend/components/Composer', () => ({
  useChatInputReasoningEffortSelection: () => ({
    selectReasoningEffort: mockSelectReasoningEffort,
  }),
  ComposerModelPill: (props: object) =>
    jest.requireActual('react').createElement('ModelPill', props),
  useComposerDraftModelHandoff: jest.requireActual(
    '@/frontend/components/Composer/hooks/useComposerDraftModelHandoff',
  ).useComposerDraftModelHandoff,
  ComposerAttachments: () => null,
  useComposerActions: () => ({
    getState: () => ({ draft: mockDraft, attachments: [], isSubmitting: false }),
    setDraft: mockNoop,
  }),
  useComposerAttachments: () => [],
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => selector(mockDraft),
  useComposerMeta: () => ({ inputRef: { current: null } }),
  useComposerPickerSession: () => ({ close: mockNoop }),
  useComposerPresentationActions: () => ({ runInputReplacement: mockNoop }),
  useComposerState: () => ({ draft: mockDraft, attachments: [] }),
  useOptionalComposerFocusSource: () => mockFocusSource,
}));
jest.mock('@/frontend/components/McpApp', () => ({
  useMcpAppConversation: () => undefined,
  McpAppContextNotice: () => null,
}));
const mockUseModelPickerDataCalls: unknown[] = [];
const mockUseSelectedModelItemCalls: unknown[] = [];

jest.mock('@/frontend/components/ModelPicker', () => ({
  useModelPickerData: (options: { providerId?: string }) => {
    mockUseModelPickerDataCalls.push(options);
    return {
      hasLoadedCatalog: mockHasLoadedCatalog,
      cloudState: mockSubscriptionCloud,
      modelItems:
        options.providerId === mockCloudProviderId
          ? [
              {
                modelId: 'cherryai-subscription::paid',
                model: { providerId: mockCloudProviderId, modelId: 'paid' },
              },
            ]
          : [],
      getModelItem: (id: string | null) =>
        id && (!mockHasLoadedCatalog || mockCatalogModels.has(id))
          ? {
              ...mockModelItem,
              modelId: id,
              model: { id, capabilities: mockModelCapabilities },
            }
          : undefined,
    };
  },
  useSelectedModelItem: ({ enabled, modelId }: { enabled?: boolean; modelId: string | null }) => {
    mockUseSelectedModelItemCalls.push({ enabled, modelId });
    return {
      error: undefined,
      hasResolved: true,
      isLoading: false,
      item:
        enabled !== false && modelId && (!mockHasLoadedCatalog || mockCatalogModels.has(modelId))
          ? {
              ...mockModelItem,
              modelId,
              model: { id: modelId, capabilities: mockModelCapabilities },
            }
          : undefined,
    };
  },
  ModelPickerDrawer: (props: object) =>
    jest.requireActual('react').createElement('ModelPickerDrawer', props),
  ModelPickerIcon: () => null,
}));
jest.mock('@/shared/utils/modelPurpose', () => ({
  isImageGenerationModel: () => mockImageMode,
  isTextGenerationModel: () => !mockImageMode,
}));
jest.mock('@/frontend/components/PaintingInput', () => ({
  PaintingInputProvider: ({ children }: { children: ReactNode }) => children,
  PaintingInput: (props: object) =>
    jest.requireActual('react').createElement('PaintingInput', props),
}));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 16 }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../ChatInputSurface', () => ({
  ChatInputAccessories: ({ children }: { children: ReactNode }) => children,
  ChatInputComposer: (props: object) =>
    jest.requireActual('react').createElement('TextComposer', props),
  ChatInputSurface: (props: { secondaryAction?: ReactNode; trailingAction?: ReactNode }) =>
    jest
      .requireActual('react')
      .createElement('TextSurface', props, props.secondaryAction, props.trailingAction),
}));
jest.mock('../components/AudioAttachmentNotice', () => ({ AudioAttachmentNotice: () => null }));
jest.mock('../components/ChatInputEffortOverlay', () => ({
  ChatInputEffortOverlay: ({ children, ...props }: { children: ReactNode }) =>
    jest.requireActual('react').createElement('EffortOverlay', props, children),
  ChatInputEffortTrigger: () => null,
}));
jest.mock('../components/ChatInputMenu', () => ({ ChatInputMenu: () => null }));
jest.mock('../components/ChatInputQueue', () => ({ ChatInputQueue: () => null }));
jest.mock('../hooks/useChatInputMcpPrompts', () => ({ useChatInputMcpPrompts: () => [] }));
jest.mock('../hooks/useChatInputReasoningEfforts', () => ({
  useChatInputReasoningEfforts: () => mockReasoningEfforts,
}));

jest.mock('../hooks/useChatInputModelPicker', () => ({
  useChatInputModelPicker: (props: typeof mockPickerApi) => {
    mockPickerApi = props;
    return jest.requireActual('../hooks/useChatInputModelPicker').useChatInputModelPicker(props);
  },
}));
jest.mock('../hooks/useChatSelectionHandoff', () => ({ useChatSelectionHandoff: () => undefined }));
jest.mock('../utils/chatInputPlugins', () => ({ getConnectedChatInputPlugins: () => [] }));

const fields: QuoteFields = {
  quotes: [
    {
      id: 'quote',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: 'Original snapshot',
    },
  ],
  quoteAuthor: { role: 'assistant', name: 'Original Agent' },
};
let renderer: ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  mockImageMode = false;
  mockModelCapabilities = [];
  mockAgentModel = undefined;
  mockAgentMode = 'standard';
  mockDefaultWorkspaceFolderId = null;
  mockSession = { model: 'p::m', updatedAt: '2026-11-18T00:00:00.000Z' };
  mockHasLoadedCatalog = false;
  mockSubscriptionCloud = undefined;
  mockCatalogModels = new Set(['p::m']);
  mockEditing = null;
  mockSshProfiles = [];
  mockSshTarget = null;
  mockSshClearedContextId = undefined;
  mockSshAvailable = false;
  mockFocusSource.set(true);
  mockGetRememberedTarget.mockReset();
  mockDecideRememberedTarget.mockReset();
  mockDraft = '';
  mockReasoningEfforts = [];
  mockUseModelPickerDataCalls.length = 0;
  mockUseSelectedModelItemCalls.length = 0;
  mockControls.canSend = true;
  mockControls.isApprovalPending = false;
  mockControls.isBusy = false;
  mockEditMessage.mockResolvedValue(undefined);
  mockSaveMessageEdit.mockResolvedValue({ state: 'applied', value: undefined });
  mockFields = fields;
  mockSend.mockResolvedValue(undefined);
});
afterEach(() => act(() => renderer.unmount()));
const mount = async () => {
  await act(async () => {
    renderer = create(<ChatInput agentId="a" sessionId="s" controls={mockControls as never} />);
  });
};

test.each([
  { image: false, mode: 'standard', sessionId: undefined, inherits: true },
  { image: true, mode: 'standard', sessionId: undefined, inherits: true },
  { image: false, mode: 'minimal', sessionId: undefined, inherits: false },
  { image: false, mode: 'standard', sessionId: 's', inherits: false },
] as const)(
  'uses the Agent default only in a standard draft (image=$image, mode=$mode, session=$sessionId)',
  async ({ image, mode, sessionId, inherits }) => {
    mockImageMode = image;
    mockAgentMode = mode;
    mockAgentModel = 'p::m';
    mockDefaultWorkspaceFolderId = 'reports';
    await act(async () => {
      renderer = create(
        <ChatInput agentId="a" sessionId={sessionId} controls={mockControls as never} />,
      );
    });
    const input = renderer.root.findByType((image ? 'PaintingInput' : 'TextSurface') as never);
    const menu = image ? input.props.menu : input.props.leadingAction;
    expect(menu.props.defaultFolderId).toBe(inherits ? 'reports' : null);
  },
);

test.each(['s', undefined])(
  'selects a subscription model in the composer (%s) without sending',
  async (sessionId) => {
    const paidModelId = 'cherryai-subscription::paid';
    mockAgentModel = 'p::m';
    mockSubscriptionCloud = {
      phase: 'ready',
      isRefreshing: false,
      plans: null,
      models: [CloudModelSchema.parse({ id: 'paid', available_features: ['chat'] })],
      account: {
        account: { id: 'a', status: 'active' },
        device: { id: 'd' },
        quota_pools: [],
        measured_at: '2026-01-01T00:00:00Z',
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: ['paid'] }],
      },
    };
    const source = createComposerValue<ChatSubscriptionModelChoice | undefined>(undefined);
    await act(async () => {
      renderer = create(
        <ChatInput
          agentId="a"
          controls={mockControls as never}
          sessionId={sessionId}
          subscriptionModelSource={source}
        />,
      );
    });
    expect(source.get()?.modelId).toBe('p::m');
    act(() => source.get()?.open());
    const subscriptionDrawer = () =>
      renderer.root
        .findAllByType('ModelPickerDrawer' as never)
        .find((item) => item.props.cloudSubscriptionOnly);
    expect(subscriptionDrawer()?.props.open).toBe(true);
    await act(async () => subscriptionDrawer()?.props.onSelect({ modelId: paidModelId }));
    expect(subscriptionDrawer()?.props.open).toBe(false);
    expect(source.get()?.modelId).toBe(paidModelId);
    if (sessionId)
      expect(mockUpdateAgentSession).toHaveBeenCalledWith(sessionId, { model: paidModelId });
    else expect(mockUpdateAgentSession).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  },
);

test('keeps the local draft and Stop accessible during approval while blocking submission', async () => {
  mockReasoningEfforts = ['low', 'high'];
  await mount();
  const pill = () => renderer.root.findByType('ModelPill' as never);
  const drawer = () => renderer.root.findByType('ModelPickerDrawer' as never);
  const effort = () => renderer.root.findByType('EffortOverlay' as never);

  act(() => pill().props.onPress());
  expect(drawer().props.open).toBe(true);
  mockControls = { ...mockControls, isApprovalPending: true, isBusy: true };
  mockDraft = 'A follow-up draft';
  await act(async () =>
    renderer.update(<ChatInput agentId="a" sessionId="s" controls={mockControls as never} />),
  );

  expect(pill().props.disabled).toBe(true);
  expect(drawer().props.open).toBe(false);
  expect(effort().props.enabled).toBe(false);
  await act(async () => {
    pill().props.onPress();
    drawer().props.onSelect({ ...mockModelItem, modelId: 'p::next' });
    effort().props.onChange('high');
  });
  expect(drawer().props.open).toBe(false);
  expect(mockUpdateAgentSession).not.toHaveBeenCalled();
  expect(mockSelectReasoningEffort).not.toHaveBeenCalled();

  const composer = renderer.root.findByType('TextComposer' as never);
  expect(composer.props.canSend).toBe(false);
  expect(composer.props.streaming).toBe(true);
  for (let ancestor = composer.parent; ancestor; ancestor = ancestor.parent) {
    expect(ancestor.props.pointerEvents).not.toBe('none');
    expect(ancestor.props.accessibilityElementsHidden).not.toBe(true);
  }
  expect(renderer.root.findByType('TextSurface' as never).props.leadingAction.props).toMatchObject({
    enabled: false,
    media: 'all',
    mode: 'standard',
  });
  act(() => composer.props.onStop());
  expect(mockControls.cancel).toHaveBeenCalledTimes(1);
  expect(mockSend).not.toHaveBeenCalled();
});

test('approval keeps the selected reply models and disables the clear button', async () => {
  await mount();
  act(() => mockPickerApi.setReplyModels(['p::m', 'p::next'] as UniqueModelId[]));
  expect(mockPickerApi.replyModels).toEqual(['p::m', 'p::next']);

  mockControls = { ...mockControls, isApprovalPending: true, isBusy: true };
  await act(async () =>
    renderer.update(<ChatInput agentId="a" sessionId="s" controls={mockControls as never} />),
  );

  const clearButton = renderer.root.findByProps({ testID: 'composer-reply-models-clear' });
  expect(clearButton.props.disabled).toBe(true);
  act(() => clearButton.props.onPress());
  expect(mockPickerApi.replyModels).toEqual(['p::m', 'p::next']);
});

test('the SSH picker names an unverified target and keeps it unavailable', () => {
  mockSshProfiles = [{ ...mockSshProfile, isEnabled: true }];
  act(() => {
    renderer = create(
      <ChatInputSshSheet
        canClearDefault={false}
        contextId="draft:unverified-ssh"
        onClose={mockNoop}
        onSelect={mockNoop}
        open
      />,
    );
  });
  const row = renderer.root.findByProps({ testID: `chat-ssh-${mockSshProfile.id}` });
  expect(row.props.accessibilityLabel).toContain(mockSshProfile.name);
  expect(row.props.accessibilityState).toMatchObject({ disabled: true, selected: false });
  expect(row.findByProps({ children: 'ssh.untrusted' })).toBeDefined();
});

test('the SSH picker hides disconnect after the draft explicitly opts out', () => {
  const contextId = 'draft:ssh-draft';
  act(() => {
    renderer = create(
      <ChatInputSshSheet
        canClearDefault
        contextId={contextId}
        onClose={mockNoop}
        onSelect={mockNoop}
        open
      />,
    );
  });
  const disconnectButton = () =>
    renderer.root
      .findAllByType('Button' as never)
      .find((node) => node.props.children === 'ssh.clearTarget');
  expect(disconnectButton()).toBeDefined();

  act(() => {
    mockSshClearedContextId = contextId;
    for (const listener of mockSshTargetListeners) listener();
  });
  expect(disconnectButton()).toBeUndefined();
});

test.each(['minimal', 'standard'] as const)(
  '%s chat submits a managed PDF attachment',
  async (mode) => {
    mockAgentMode = mode;
    mockFields = {};
    await mount();
    const fileEntryId = FileEntryIdSchema.parse('00000000-0000-7000-8000-000000000001');
    await act(async () => {
      await renderer.root.findByType('TextComposer' as never).props.onSend({
        text: 'Summarize the PDF',
        attachments: [
          {
            fileEntryId,
            id: 'file:ready',
            kind: 'file',
            mediaType: 'application/pdf',
            name: 'report.pdf',
            size: 128,
            status: 'ready',
            uri: 'file:///private/managed/report.pdf',
          },
        ],
      } satisfies ComposerSendPayload);
    });
    expect(mockSend).toHaveBeenCalledWith({
      parts: [
        { type: 'text', text: 'Summarize the PDF' },
        { type: 'file', fileEntryId, mediaType: 'application/pdf', filename: 'report.pdf' },
      ],
    });
  },
);

test('pure mode hides attachments for text-only models and exposes image-only menu for vision models', async () => {
  mockAgentMode = 'pure';
  mockModelCapabilities = [];
  await mount();
  let surface = renderer.root.findByType('TextSurface' as never);
  expect(surface.props.attachmentMode).toBe('text-only');
  expect(surface.props.leadingAction).toBeUndefined();
  expect(renderer.root.findByType('ModelPickerDrawer' as never).props.modelType).toBe('text');

  act(() => renderer.unmount());
  mockModelCapabilities = [MODEL_CAPABILITY.IMAGE_RECOGNITION];
  await mount();
  surface = renderer.root.findByType('TextSurface' as never);
  expect(surface.props.attachmentMode).toBeUndefined();
  expect(surface.props.leadingAction?.props).toMatchObject({ media: 'images', mode: 'pure' });
});

test('text send captures one attempt, sends the primary quote, and clears only after admission', async () => {
  let admit!: () => void;
  mockSend.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      admit = resolve;
    }),
  );
  await mount();
  let pending!: Promise<unknown>;
  act(() => {
    pending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: `${createQuoteMention(fields.quotes![0])} My request`,
      attachments: [],
    } satisfies ComposerSendPayload);
  });
  expect(mockCapture).toHaveBeenCalledTimes(1);
  // A cached Session model must not be sent as a per-turn override.
  expect(mockSend.mock.calls[0][0]).not.toHaveProperty('modelId');
  expect(mockSend.mock.calls[0][0].parts).toEqual([
    {
      type: 'text',
      text: '“Original snapshot” My request',
      ...fields,
      quotes: readQuoteMentions(
        `${createQuoteMention(fields.quotes![0])} My request`,
        fields.quotes,
      ).quotes,
    },
  ]);
  expect(mockFinish).not.toHaveBeenCalled();
  mockFields = {};
  await act(async () => {
    admit();
    await pending;
  });
  expect(mockFinish.mock.calls).toEqual([[true], [false]]);
});

test('sending mixed mentions preserves SSH labels and all ranges after removing link syntax', async () => {
  mockSshTarget = { profile: mockSshProfile };
  const skillId = '00000000-0000-4000-8000-000000000002';
  const selection = {
    file_entry_id: '00000000-0000-7000-8000-000000000003',
    anchor: { format: 'docx' as const, paragraph: 0 },
    excerpt: 'Selected paragraph',
  };
  const ssh = createSshMention('SSH · guoxu', mockSshProfile);
  const draft = `📄 ${createQuoteMention(fields.quotes![0])} ${ssh} [飞书](${createPluginMentionUrl(mockSshProfile.id, 'feishu')}) [notes](${createSkillMentionUrl(skillId)}) ${createSelectionMention('a.docx · ¶1', selection)} ${ssh}`;
  const text = '📄 “Original snapshot” SSH · guoxu 飞书 notes a.docx · ¶1 SSH · guoxu';
  await mount();
  await act(async () => {
    await renderer.root
      .findByType('TextComposer' as never)
      .props.onSend({ text: draft, attachments: [] });
  });
  expect(mockSend.mock.calls[0][0].parts).toEqual([
    {
      type: 'text',
      text,
      quoteAuthor: fields.quoteAuthor,
      quotes: [{ ...fields.quotes![0], reference: { label: '“Original snapshot”', offset: 3 } }],
      pluginReferences: [
        { type: 'plugin', pluginId: 'feishu', label: '飞书', offset: text.indexOf('飞书') },
      ],
      skillReferences: [{ type: 'skill', skillId, label: 'notes', offset: text.indexOf('notes') }],
      selectionReferences: [
        { type: 'selection', selection, label: 'a.docx · ¶1', offset: text.indexOf('a.docx') },
      ],
      sshReferences: [
        { type: 'ssh', label: 'SSH · guoxu', offset: text.indexOf('SSH · guoxu') },
        { type: 'ssh', label: 'SSH · guoxu', offset: text.lastIndexOf('SSH · guoxu') },
      ],
    },
  ]);
});

test('a stale SSH mention is rejected before sending its display snapshot', async () => {
  mockSshTarget = {
    profile: { ...mockSshProfile, revision: '33333333-3333-4333-8333-333333333333' },
  };
  await mount();
  await expect(
    renderer.root.findByType('TextComposer' as never).props.onSend({
      text: createSshMention('SSH · guoxu', mockSshProfile),
      attachments: [],
    }),
  ).rejects.toThrow();
  expect(mockSend).not.toHaveBeenCalled();
});

test('one SSH restore confirmation lets the original message use the selected target', async () => {
  mockSshAvailable = true;
  mockGetRememberedTarget.mockResolvedValueOnce(mockSshProfile);
  mockDecideRememberedTarget.mockImplementationOnce(async () => {
    mockSshTarget = { profile: mockSshProfile };
  });
  await mount();
  let pending!: Promise<void>;
  await act(async () => {
    pending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: `${createSshMention('SSH · router', mockSshProfile)} Check status`,
      attachments: [],
    } satisfies ComposerSendPayload);
  });
  expect(mockSend).not.toHaveBeenCalled();
  const dialog = renderer.root.findByType('Dialog' as never);
  expect(dialog.findByProps({ children: 'operator@router.local:22 · /srv/logs' })).toBeDefined();
  expect(dialog.findByProps({ children: 'ssh.permissions.chatNotice' })).toBeDefined();
  expect(dialog.findAllByType('Button' as never)).toHaveLength(2);
  const confirm = dialog.findByProps({ children: 'ssh.restoreTarget.confirm' });
  await act(async () => {
    confirm.props.onPress();
    await pending;
  });
  expect(mockDecideRememberedTarget).toHaveBeenCalledWith('s', mockSshProfile, 'restore');
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(mockSend.mock.calls[0][0].parts).toEqual([
    {
      type: 'text',
      text: 'SSH · router Check status',
      sshReferences: [{ type: 'ssh', label: 'SSH · router', offset: 0 }],
    },
  ]);
});

test('dismissing SSH restoration cancels admission so the composer can keep the draft', async () => {
  mockSshAvailable = true;
  mockGetRememberedTarget.mockResolvedValueOnce(mockSshProfile);
  await mount();
  let pending!: Promise<void>;
  await act(async () => {
    pending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: 'Check status',
      attachments: [],
    } satisfies ComposerSendPayload);
  });
  await act(async () => {
    renderer.root.findByType('Dialog' as never).props.onOpenChange(false);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
  expect(mockDecideRememberedTarget).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test('layout-phase blur cancels SSH restore and focus re-arms it without rendering the input', async () => {
  mockSshAvailable = true;
  const remembered = Promise.withResolvers<typeof mockSshProfile>();
  mockGetRememberedTarget.mockReturnValueOnce(remembered.promise);
  const input = <ChatInput agentId="a" sessionId="s" controls={mockControls as never} />;
  const tree = (focused: boolean, onLayout?: () => void) => (
    <>
      <FocusObserver focused={focused} onLayout={onLayout} />
      {input}
    </>
  );
  act(() => {
    renderer = create(tree(true));
  });
  const props = renderer.root.findByType('TextComposer' as never).props;
  const payload = { text: 'Check status', attachments: [] };
  const sending = props.onSend(payload) as Promise<void>;
  const cancelled = expect(sending).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockGetRememberedTarget).toHaveBeenCalledTimes(1);

  let blurredSend!: Promise<void>;
  act(() => {
    renderer.update(
      tree(false, () => {
        blurredSend = props.onSend(payload);
      }),
    );
  });
  await expect(blurredSend).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockGetRememberedTarget).toHaveBeenCalledTimes(1);
  act(() => renderer.update(tree(true)));
  expect(renderer.root.findByType('TextComposer' as never).props).toBe(props);
  await act(async () => {
    remembered.resolve(mockSshProfile);
    await cancelled;
  });
  expect(mockSend).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType('Dialog' as never)).toHaveLength(0);

  mockGetRememberedTarget.mockResolvedValueOnce(mockSshProfile);
  let retry!: Promise<void>;
  await act(async () => {
    retry = props.onSend(payload);
  });
  const retryCancelled = expect(retry).rejects.toMatchObject({ name: 'AbortError' });
  expect(renderer.root.findAllByType('Dialog' as never)).toHaveLength(1);
  act(() => renderer.update(tree(false)));
  await act(async () => retryCancelled);
  expect(renderer.root.findAllByType('Dialog' as never)).toHaveLength(0);
  expect(mockDecideRememberedTarget).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test('an SSH confirmation that completes after the session changes cannot send', async () => {
  mockSshAvailable = true;
  mockGetRememberedTarget.mockResolvedValueOnce(mockSshProfile);
  const decision = Promise.withResolvers<void>();
  mockDecideRememberedTarget.mockReturnValueOnce(decision.promise);
  await mount();

  let sending!: Promise<void>;
  await act(async () => {
    sending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: 'Check status',
      attachments: [],
    } satisfies ComposerSendPayload);
  });
  const cancelled = expect(sending).rejects.toMatchObject({ name: 'AbortError' });
  await act(async () => {
    renderer.root.findByProps({ children: 'ssh.restoreTarget.confirm' }).props.onPress();
  });
  expect(mockDecideRememberedTarget).toHaveBeenCalledWith('s', mockSshProfile, 'restore');

  act(() => {
    renderer.update(<ChatInput agentId="a" sessionId="next" controls={mockControls as never} />);
  });
  await act(async () => {
    decision.resolve();
    await cancelled;
  });
  expect(mockSend).not.toHaveBeenCalled();
});

test('parallel sends skip SSH restoration and reject drafts that explicitly mention SSH', async () => {
  mockSshAvailable = true;
  mockGetRememberedTarget.mockResolvedValue(mockSshProfile);
  await mount();
  await act(async () => mockPickerApi.setReplyModels(['p::m', 'p::other']));
  const composer = renderer.root.findByType('TextComposer' as never);
  let ordinarySend!: Promise<void>;
  await act(async () => {
    ordinarySend = composer.props.onSend({ text: 'Summarize this chat', attachments: [] });
    void ordinarySend.catch(() => {});
  });
  expect(mockGetRememberedTarget).not.toHaveBeenCalled();
  expect(mockSend).toHaveBeenCalledWith(
    expect.objectContaining({ additionalModelIds: ['p::other'] }),
  );
  await ordinarySend;

  const sshSend: Promise<void> = composer.props.onSend({
    text: `${createSshMention('SSH · router', mockSshProfile)} Check status`,
    attachments: [],
  });
  await expect(sshSend).rejects.toThrow('SSH requires a single reply model.');
  await expect(
    sshSend.catch((error: unknown) => composer.props.getSendErrorLabel(error)),
  ).resolves.toBe('chat.input.sendError.sshParallelUnsupported');
  expect(mockDecideRememberedTarget).not.toHaveBeenCalled();
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('image send captures before attachment preparation and consumes that attempt after an await', async () => {
  mockImageMode = true;
  await mount();
  const painting = renderer.root.findByType('PaintingInput' as never);
  expect(painting.props.preparePrompt('Draw it', [])).toBe('Draw it');
  expect(mockCapture).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  mockFields = {};
  await act(async () => {
    await painting.props.onGenerate({
      prompt: 'Draw it',
      attachments: [],
      mode: 'generate',
      paramValues: {},
      modelId: 'p::m',
      modelName: 'Model',
    } satisfies PaintingInputSubmission);
  });
  expect(mockSend.mock.calls[0][0].parts).toEqual([{ type: 'text', text: 'Draw it', ...fields }]);
  expect(mockCapture).toHaveBeenCalledTimes(1);
  expect(mockFinish.mock.calls).toEqual([[true], [false]]);
});

test('image preparation failure releases its attempt without admitting or clearing the quote', async () => {
  mockImageMode = true;
  await mount();
  const painting = renderer.root.findByType('PaintingInput' as never);
  painting.props.preparePrompt('Draw it', []);
  painting.props.onSubmissionSettled();
  expect(mockCapture).toHaveBeenCalledTimes(1);
  expect(mockFinish.mock.calls).toEqual([[false]]);
  expect(mockFields).toBe(fields);
  expect(mockSend).not.toHaveBeenCalled();
});

test.each(['Original question', '   '])(
  'disables unchanged or blank question edits: %j',
  async (draft) => {
    mockEditing = { messageId: 'question', initialText: 'Original question', attachmentCount: 2 };
    mockDraft = draft;
    mockControls.canSend = undefined;
    await mount();
    const composer = renderer.root.findByType('TextComposer' as never);
    expect(composer.props.canSend).toBe(false);
  },
);

test('editing keeps banner surface and menu with media and unsupported rows off', async () => {
  mockSshAvailable = true;
  mockEditing = { messageId: 'question', initialText: 'Original question', attachmentCount: 2 };
  mockDraft = 'Changed question';
  await mount();
  const banner = renderer.root.findByType('Surface' as never);
  expect(banner.props).toMatchObject({ shape: 'pill', testID: 'chat-input-editing-banner' });
  const surface = renderer.root.findByType('TextSurface' as never);
  expect(surface.props.leadingAction.props).toMatchObject({
    enabled: true,
    media: 'all',
    mediaDisabled: true,
    onPickSsh: undefined,
    promptAgentId: 'a',
    showPlugins: false,
    skillAgentId: 'a',
  });
  expect(surface.props.attachmentMode).toBe('text-only');
  expect(surface.props.secondaryAction).toBeDefined();
  const composer = renderer.root.findByType('TextComposer' as never);
  expect(composer.props.canSend).toBe(true);
  await act(async () => composer.props.onSend({ text: 'Changed question', attachments: [] }));
  expect(mockEditMessage).toHaveBeenCalledWith(
    expect.objectContaining({ messageId: 'question', text: 'Changed question' }),
  );
});

test('busy question edit cannot be sent even when its text changed', async () => {
  mockEditing = { messageId: 'question', initialText: 'Original question', attachmentCount: 0 };
  mockDraft = 'Changed question';
  mockControls.isBusy = true;
  await mount();
  const composer = renderer.root.findByType('TextComposer' as never);
  expect(composer.props.canSend).toBe(false);
});

test('dual-mode question editing keeps Save only inside the single-row pill and routes primary send to Save & resend', async () => {
  mockEditing = {
    messageId: 'question',
    initialText: 'Original question',
    attachmentCount: 0,
    saveQuestionEdit: mockSaveAction,
  };
  mockDraft = 'Changed question';
  await mount();

  const banner = renderer.root.findByProps({ testID: 'chat-input-editing-banner' });
  expect(banner.type).toBe('Surface');
  expect(banner.props.shape).toBe('pill');
  const saveOnly = banner.findByProps({ testID: 'chat-input-editing-save-only' });
  expect(banner.findByProps({ testID: 'chat-input-editing-cancel' })).toBeDefined();
  expect(renderer.root.findAllByProps({ testID: 'chat-input-editing-save-resend' })).toHaveLength(
    0,
  );
  expect(saveOnly.props).toMatchObject({
    disabled: false,
    shape: 'pill',
    size: 'xs',
    variant: 'secondary',
    children: 'chat.input.editing.saveOnly',
  });

  const composer = renderer.root.findByType('TextComposer' as never);
  expect(composer.props.canSend).toBe(true);
  expect(composer.props.labels).toMatchObject({
    send: 'chat.input.editing.saveAndResend',
    sendFailed: 'chat.messageActions.editQuestionFailed',
  });

  await act(async () => {
    saveOnly.props.onPress();
    await Promise.resolve();
  });
  expect(mockSaveMessageEdit).toHaveBeenCalledWith({
    text: 'Changed question',
    quoteFields: {},
  });
  expect(mockEditMessage).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();

  await act(async () => {
    await composer.props.onSend({ text: 'Changed question', attachments: [] });
  });
  expect(mockEditMessage).toHaveBeenCalledWith(
    expect.objectContaining({ messageId: 'question', sessionId: 's', text: 'Changed question' }),
  );
  expect(mockSaveMessageEdit).toHaveBeenCalledTimes(1);
});

test('both edit actions keep the surviving quote ID and a newly inserted quote at their actual offsets', async () => {
  const prefix = '12345678901234567890123456789012';
  const first = { ...fields.quotes![0]!, id: 'first', text: prefix + 'A' };
  const kept = { ...first, id: 'second', text: prefix + 'B' };
  const added = { ...first, id: 'third', text: 'New' };
  mockFields = { quotes: [first, kept, added], quoteAuthor: fields.quoteAuthor };
  mockEditing = {
    messageId: 'question',
    initialText: `${createQuoteMention(first)} ${createQuoteMention(kept)}`,
    saveQuestionEdit: mockSaveAction,
  };
  mockDraft = `  ${createQuoteMention(kept)} + ${createQuoteMention(added)}  `;
  await mount();
  const label = `“${prefix}…”`;
  const edit = {
    text: `${label} + “New”`,
    quoteFields: {
      quoteAuthor: fields.quoteAuthor,
      quotes: [
        { ...kept, reference: { label, offset: 0 } },
        { ...added, reference: { label: '“New”', offset: label.length + 3 } },
      ],
    },
  };
  await act(async () => {
    renderer.root.findByProps({ testID: 'chat-input-editing-save-only' }).props.onPress();
  });
  expect(mockSaveMessageEdit).toHaveBeenCalledWith(edit);
  await act(async () =>
    renderer.root.findByType('TextComposer' as never).props.onSend({
      text: mockDraft.trim(),
      attachments: [],
    }),
  );
  expect(mockEditMessage).toHaveBeenCalledWith(expect.objectContaining(edit));
});

test('disables primary resend when canSaveAndResend is false while keeping inline Save only usable', async () => {
  mockEditing = {
    messageId: 'question',
    initialText: 'Original question',
    attachmentCount: 0,
    saveQuestionEdit: mockSaveAction,
    canSaveAndResend: false,
  };
  mockDraft = 'Changed question';
  await mount();

  const composer = renderer.root.findByType('TextComposer' as never);
  expect(composer.props.canSend).toBe(false);
  const saveOnly = renderer.root.findByProps({ testID: 'chat-input-editing-save-only' });
  expect(saveOnly.props.disabled).toBe(false);

  await act(async () => {
    saveOnly.props.onPress();
    await Promise.resolve();
  });
  expect(mockSaveMessageEdit).toHaveBeenCalledWith({
    text: 'Changed question',
    quoteFields: {},
  });
  expect(mockEditMessage).not.toHaveBeenCalled();
});

test('omits Save only when the message target does not support in-place edits and disables resend while unchanged', async () => {
  mockEditing = {
    messageId: 'question',
    initialText: 'Original question',
    attachmentCount: 0,
  };
  mockDraft = 'Original question';
  await mount();

  expect(renderer.root.findAllByProps({ testID: 'chat-input-editing-save-only' })).toHaveLength(0);
  expect(renderer.root.findByType('TextComposer' as never).props.canSend).toBe(false);
});

test.each(['text', 'image'] as const)(
  '%s edit passes a missing target rejection back to the composer',
  async (presentation) => {
    mockImageMode = presentation === 'image';
    mockEditing = { messageId: 'question', initialText: 'Original question', attachmentCount: 0 };
    const text = 'Changed question';
    mockDraft = text;
    const error = new AgentProtocolError({
      code: 'MESSAGE_NOT_FOUND',
      message: 'The edited question is unavailable.',
      retryable: false,
    });
    mockEditMessage.mockRejectedValueOnce(error);
    await mount();

    const result = mockImageMode
      ? renderer.root.findByType('PaintingInput' as never).props.onGenerate({
          prompt: text,
          attachments: [],
          modelId: 'p::m',
          modelName: 'Model',
          mode: 'generate',
          paramValues: {},
        } satisfies PaintingInputSubmission)
      : renderer.root.findByType('TextComposer' as never).props.onSend({ text, attachments: [] });
    await expect(result).rejects.toBe(error);
    expect(mockEditMessage).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'question', text }),
    );
    expect(mockSend).not.toHaveBeenCalled();
  },
);

test('question edit narrows the tools menu and restores it on cancel', async () => {
  mockSshAvailable = true;
  await mount();
  const surface = () => renderer.root.findByType('TextSurface' as never);
  expect(surface().props.leadingAction.props).toMatchObject({
    mediaDisabled: false,
    showPlugins: true,
    skillAgentId: 'a',
    promptAgentId: 'a',
  });
  expect(surface().props.leadingAction.props.onPickSsh).toEqual(expect.any(Function));
  mockEditing = { messageId: 'question', initialText: 'Original question', attachmentCount: 0 };
  await act(async () =>
    renderer.update(
      <ChatInput agentId="a" sessionId="s" controls={{ ...mockControls } as never} />,
    ),
  );
  expect(surface().props.leadingAction.props).toMatchObject({
    mediaDisabled: true,
    showPlugins: false,
    onPickSsh: undefined,
    skillAgentId: 'a',
    promptAgentId: 'a',
  });
  mockEditing = null;
  await act(async () =>
    renderer.update(
      <ChatInput agentId="a" sessionId="s" controls={{ ...mockControls } as never} />,
    ),
  );
  expect(surface().props.leadingAction.props).toMatchObject({
    mediaDisabled: false,
    showPlugins: true,
    skillAgentId: 'a',
    promptAgentId: 'a',
  });
  expect(surface().props.leadingAction.props.onPickSsh).toEqual(expect.any(Function));
});

test('painting presentation keeps the tools menu with media disabled while editing', async () => {
  mockImageMode = true;
  mockEditing = { messageId: 'question', initialText: 'Original prompt', attachmentCount: 1 };
  mockDraft = 'Updated prompt';
  await mount();
  const paintingInput = renderer.root.findByType('PaintingInput' as never);
  expect(paintingInput.props.attachmentsEnabled).toBe(false);
  expect(paintingInput.props.menu.props).toMatchObject({
    enabled: true,
    media: 'images',
    mediaDisabled: true,
  });
});

test('keeps the first reply model and saves a later draft pick after the Session handoff', async () => {
  mockAgentModel = 'p::default';
  mockFields = {};
  let finish!: () => void;
  mockSend.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  await act(async () => {
    renderer = create(<ChatInput agentId="a" controls={mockControls as never} />);
  });
  await act(async () => mockPickerApi.selectModel('p::m'));
  let sending!: Promise<unknown>;
  act(() => {
    sending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: 'First question',
      attachments: [],
    } satisfies ComposerSendPayload);
  });
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ sessionModelId: 'p::m' }));

  await act(async () => mockPickerApi.selectModel('p::next'));
  expect(mockUpdateAgentSession).not.toHaveBeenCalled();
  await act(async () => {
    renderer.update(<ChatInput agentId="a" sessionId="s" controls={mockControls as never} />);
    finish();
    await sending;
  });

  expect(mockUpdateAgentSession).toHaveBeenCalledTimes(1);
  expect(mockUpdateAgentSession).toHaveBeenCalledWith('s', { model: 'p::next' });
  expect(mockPickerApi.selectedModelId).toBe('p::next');
});

test('falls back from removed or disallowed draftModel to agent.model and clears replyModels on Agent switch', async () => {
  const defaultModel = 'p::default' as UniqueModelId;
  const customModel = 'p::custom' as UniqueModelId;
  const thirdModel = 'p::third' as UniqueModelId;
  mockAgentModel = defaultModel;
  mockHasLoadedCatalog = true;
  mockCatalogModels = new Set([defaultModel, customModel, thirdModel]);
  const renderDraft = (agentId: string, allowedModelIds: UniqueModelId[] | null = null) => (
    <PolicyScope
      policy={agentPolicy(
        allowedModelIds ? { isManaged: true, allowedModelIds } : { isManaged: false },
      )}
    >
      <ChatInput agentId={agentId} controls={{ ...mockControls } as never} />
    </PolicyScope>
  );

  await act(async () => {
    renderer = create(renderDraft('agent-a', [defaultModel, customModel, thirdModel]));
  });
  await act(async () => {
    mockPickerApi.selectModel(customModel);
    mockPickerApi.setReplyModels([customModel, thirdModel]);
  });
  expect(mockPickerApi.selectedModelId).toBe(customModel);
  expect(mockPickerApi.replyModels).toEqual([customModel, thirdModel]);

  // Deleting customModel from the catalog returns the draft to agent.model and clears parallel mode.
  mockCatalogModels = new Set([defaultModel, thirdModel]);
  await act(async () =>
    renderer.update(renderDraft('agent-a', [defaultModel, customModel, thirdModel])),
  );
  expect(mockPickerApi.selectedModelId).toBe(defaultModel);
  expect(mockPickerApi.replyModels).toBeNull();

  // Withdrawing customModel from allowedModelIds also returns the draft to agent.model.
  mockCatalogModels = new Set([defaultModel, customModel, thirdModel]);
  await act(async () =>
    renderer.update(renderDraft('agent-a', [defaultModel, customModel, thirdModel])),
  );
  await act(async () => {
    mockPickerApi.selectModel(customModel);
    mockPickerApi.setReplyModels([customModel, thirdModel]);
  });
  await act(async () => renderer.update(renderDraft('agent-a', [defaultModel])));
  expect(mockPickerApi.selectedModelId).toBe(defaultModel);
  expect(mockPickerApi.replyModels).toBeNull();

  // Switching Agents inside a draft clears parallel replyModels from the previous Agent.
  await act(async () =>
    renderer.update(renderDraft('agent-a', [defaultModel, customModel, thirdModel])),
  );
  await act(async () => mockPickerApi.setReplyModels([customModel, thirdModel]));
  expect(mockPickerApi.replyModels).toEqual([customModel, thirdModel]);
  await act(async () =>
    renderer.update(renderDraft('agent-b', [defaultModel, customModel, thirdModel])),
  );
  expect(mockPickerApi.replyModels).toBeNull();
});

test('disables manual compaction on ChatInputSurface when canSend is false even while idle', async () => {
  mockControls.isBusy = false;
  mockControls.canSend = false;
  await act(async () => {
    renderer = create(
      <ChatInput
        agentId="a"
        sessionId="s"
        contextUsage={{
          sessionId: 's',
          messageId: 'answer-1',
          modelId: 'p::m' as UniqueModelId,
          providerId: 'p',
          providerModelId: 'm',
          tokens: 1000,
          canCompact: true,
        }}
        controls={mockControls as never}
      />,
    );
  });
  const surface = renderer.root.findByType('TextSurface' as never);
  expect(surface.props.compactDisabled).toBe(true);
  expect(surface.props.onCompactContext).toEqual(expect.any(Function));

  mockControls.canSend = true;
  await act(async () => {
    renderer.update(
      <ChatInput
        agentId="a"
        sessionId="s"
        contextUsage={{
          sessionId: 's',
          messageId: 'answer-1',
          modelId: 'p::m' as UniqueModelId,
          providerId: 'p',
          providerModelId: 'm',
          tokens: 1000,
          canCompact: true,
        }}
        controls={{ ...mockControls } as never}
      />,
    );
  });
  expect(renderer.root.findByType('TextSurface' as never).props.compactDisabled).toBe(false);
});

test('keeps full model catalog disabled on initial single-model mount until user changes draft or parallel models', async () => {
  mockAgentModel = 'p::m' as UniqueModelId;
  await act(async () => {
    renderer = create(<ChatInput agentId="a" controls={mockControls as never} />);
  });

  expect(mockUseModelPickerDataCalls).toContainEqual({ enabled: false, modelType: 'all' });
  expect(mockUseSelectedModelItemCalls).toContainEqual({ enabled: true, modelId: 'p::m' });
  expect(renderer.root.findByType('TextComposer' as never).props.canSend).toBe(true);
});

test('treats uppercase SKILL:// action mentions identically to lowercase in draft selector', async () => {
  mockImageMode = true;
  mockDraft = '[Find skills](SKILL://builtin/find-skills)';
  await mount();
  expect(renderer.root.findAllByType('PaintingInput' as never)).toHaveLength(0);
  expect(renderer.root.findByType('TextComposer' as never)).toBeDefined();
});
