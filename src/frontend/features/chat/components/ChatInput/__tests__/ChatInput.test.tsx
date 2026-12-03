import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ComposerSendPayload } from '@/frontend/components/Composer';
import type { PaintingInputSubmission } from '@/frontend/components/PaintingInput';
import { PolicyScope } from '@/frontend/components/Policy';
import { AgentProtocolError, type QuoteFields } from '@/shared/contracts/agent';
import type { AgentSessionEntity } from '@/shared/data/api/schemas/agentSessions';
import { agentPolicy } from '@/shared/data/managedPolicy';
import type { UniqueModelId } from '@/shared/data/types/model';

import { createQuoteMention, readQuoteMentions } from '../../../quotes/quoteMentions';
import { ChatInput } from '../ChatInput';
import { createPluginMentionUrl } from '../utils/pluginMentions';
import { createSelectionMention } from '../utils/selectionMentions';
import { createSkillActionMention, createSkillMentionUrl } from '../utils/skillMentions';
import { createSshMention } from '../utils/sshMentions';
let mockEditing: { messageId: string; initialText: string; attachmentCount: number } | null = null;
let mockDraft = '';
let mockSessionKey = 0;
let mockSetDraft: jest.Mock;
const mockEditMessage = jest.fn();
jest.mock('@cherrystudio/ui/components', () => ({
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
  Button: (props: object) => jest.requireActual('react').createElement('Button', props),
  Dialog: (props: object) => jest.requireActual('react').createElement('Dialog', props),
  Surface: ({ children, ...props }: { children?: ReactNode }) =>
    jest.requireActual('react').createElement('Surface', props, children),
}));
jest.mock('../hooks/useChatEditDraft', () => ({
  useChatEditDraft: () => ({
    editing: mockEditing,
    cancelEdit: jest.fn(),
    submitEdit: (_text: string, _isBusy: boolean, send: (messageId: string) => Promise<void>) =>
      send(mockEditing!.messageId),
  }),
}));

let mockImageMode = false;
let mockFields: QuoteFields;
let mockAgentModel: UniqueModelId | null | undefined;
let mockHasLoadedCatalog = false;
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
const mockQuoteActions = { capture: mockCapture };
const mockSend = jest.fn();
const mockNoop = jest.fn();
const mockControls = {
  cancel: mockNoop,
  canSend: true,
  compactContext: mockNoop,
  editMessage: mockEditMessage,
  isBusy: false,
  sendMessage: mockSend,
};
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
let mockSshTarget: { profile: typeof mockSshProfile } | null = null;
let mockSshAvailable = false;
const mockGetRememberedTarget = jest.fn();
const mockDecideRememberedTarget = jest.fn();
const mockSsh = {
  isAvailable: () => mockSshAvailable,
  getTarget: () => mockSshTarget,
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
  useIsFocused: () => true,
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
      mode: 'standard',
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
}));
jest.mock('@/frontend/components/Composer', () => ({
  useChatInputReasoningEffortSelection: () => ({ selectReasoningEffort: mockNoop }),
  useComposerDraftModelHandoff: jest.requireActual(
    '@/frontend/components/Composer/hooks/useComposerDraftModelHandoff',
  ).useComposerDraftModelHandoff,
  ComposerAttachments: () => null,
  useComposerActions: () => ({
    getState: () => ({ draft: mockDraft, attachments: [], isSubmitting: false }),
    setDraft: mockSetDraft,
  }),
  useComposerAttachments: () => [],
  useComposerMeta: () => ({ sessionKey: mockSessionKey }),
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => selector(mockDraft),
  useComposerPresentationActions: () => ({ runInputReplacement: mockNoop }),
  useComposerState: () => ({ draft: mockDraft, attachments: [] }),
}));
jest.mock('@/frontend/components/McpApp', () => ({
  useMcpAppConversation: () => undefined,
  McpAppContextNotice: () => null,
}));
const mockUseModelPickerDataCalls: unknown[] = [];
const mockUseSelectedModelItemCalls: unknown[] = [];

jest.mock('@/frontend/components/ModelPicker', () => ({
  useModelPickerData: (options: unknown) => {
    mockUseModelPickerDataCalls.push(options);
    return {
      hasLoadedCatalog: mockHasLoadedCatalog,
      getModelItem: (id: string | null) =>
        id && (!mockHasLoadedCatalog || mockCatalogModels.has(id))
          ? { ...mockModelItem, modelId: id, model: { id } }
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
          ? { ...mockModelItem, modelId, model: { id: modelId } }
          : undefined,
    };
  },
  ModelPickerDrawer: () => null,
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
  ChatInputSurface: (props: object) =>
    jest.requireActual('react').createElement('TextSurface', props),
}));
jest.mock('../components/AudioAttachmentNotice', () => ({ AudioAttachmentNotice: () => null }));
jest.mock('../components/ChatInputEffortOverlay', () => ({
  ChatInputEffortOverlay: ({ children }: { children: (value?: undefined) => ReactNode }) =>
    children(),
}));
jest.mock('../components/ChatInputMenu', () => ({ ChatInputMenu: () => null }));
jest.mock('../components/ChatInputModelPill', () => ({ ChatInputModelPill: () => null }));
jest.mock('../components/ChatInputQueue', () => ({ ChatInputQueue: () => null }));
jest.mock('../hooks/useChatInputMcpPrompts', () => ({ useChatInputMcpPrompts: () => [] }));
jest.mock('../hooks/useChatInputReasoningEfforts', () => ({
  useChatInputReasoningEfforts: () => [],
}));

jest.mock('../hooks/useChatInputModelPicker', () => ({
  useChatInputModelPicker: (props: typeof mockPickerApi) => {
    mockPickerApi = props;
    return { close: mockNoop, open: mockNoop, isOpen: false };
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
  mockAgentModel = undefined;
  mockSession = { model: 'p::m', updatedAt: '2026-11-18T00:00:00.000Z' };
  mockHasLoadedCatalog = false;
  mockCatalogModels = new Set(['p::m']);
  mockEditing = null;
  mockSshTarget = null;
  mockSshAvailable = false;
  mockGetRememberedTarget.mockReset();
  mockDecideRememberedTarget.mockReset();
  mockDraft = '';
  mockSessionKey = 0;
  mockSetDraft = jest.fn((update: (draft: string) => string) => {
    mockDraft = update(mockDraft);
  });
  mockUseModelPickerDataCalls.length = 0;
  mockUseSelectedModelItemCalls.length = 0;
  mockControls.canSend = true;
  mockControls.isBusy = false;
  mockEditMessage.mockResolvedValue(undefined);
  mockFields = fields;
  mockSend.mockResolvedValue(undefined);
});
afterEach(() => act(() => renderer.unmount()));
const mount = async () => {
  await act(async () => {
    renderer = create(<ChatInput agentId="a" sessionId="s" controls={mockControls as never} />);
  });
};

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

test('leaving a session dismisses its SSH confirmation and cancels the pending send', async () => {
  mockSshAvailable = true;
  mockGetRememberedTarget.mockResolvedValueOnce(mockSshProfile);
  await mount();
  let pending!: Promise<void>;
  await act(async () => {
    pending = renderer.root.findByType('TextComposer' as never).props.onSend({
      text: 'Check status',
      attachments: [],
    } satisfies ComposerSendPayload);
    void pending.catch(() => {});
  });
  expect(renderer.root.findAllByType('Dialog' as never)).toHaveLength(1);
  mockSessionKey = 1;
  await act(async () =>
    renderer.update(<ChatInput agentId="a" sessionId="next" controls={mockControls as never} />),
  );
  expect(renderer.root.findAllByType('Dialog' as never)).toHaveLength(0);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockDecideRememberedTarget).not.toHaveBeenCalled();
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

test('an image send settling after a switch leaves the new draft quote attempt open', async () => {
  mockImageMode = true;
  const nextFinish = jest.fn();
  const nextFields = { ...fields, quoteAuthor: { role: 'assistant' as const, name: 'Next Agent' } };
  mockCapture.mockReturnValueOnce({ fields, finish: mockFinish });
  mockCapture.mockReturnValueOnce({ fields: nextFields, finish: nextFinish });
  await mount();
  const painting = () => renderer.root.findByType('PaintingInput' as never).props;
  const first = painting();
  first.preparePrompt('Old prompt', []);
  mockSessionKey = 1;
  mockSetDraft = jest.fn();
  await act(async () =>
    renderer.update(<ChatInput agentId="a" sessionId="next" controls={mockControls as never} />),
  );
  painting().preparePrompt('New prompt', []);
  first.onSubmissionSettled();
  expect(mockFinish.mock.calls).toEqual([[false]]);
  expect(nextFinish).not.toHaveBeenCalled();
  await act(async () =>
    painting().onGenerate({
      prompt: 'New prompt',
      attachments: [],
      mode: 'generate',
      paramValues: {},
      modelId: 'p::m',
      modelName: 'Model',
    } satisfies PaintingInputSubmission),
  );
  expect(mockSend.mock.calls[0][0].parts).toEqual([
    { type: 'text', text: 'New prompt', ...nextFields },
  ]);
  expect(nextFinish).toHaveBeenCalledWith(true);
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

test('retains skill mentions in the new buffer but clears them on an Agent change within it', async () => {
  const input = (agentId: string) => (
    <ChatInput agentId={agentId} controls={{ ...mockControls } as never} />
  );
  const mention = createSkillActionMention('create', 'Create');
  await act(async () => {
    renderer = create(input('first'));
  });

  mockSessionKey = 1;
  mockDraft = mention;
  const firstBuffer = mockSetDraft;
  mockSetDraft = jest.fn((update: (draft: string) => string) => {
    mockDraft = update(mockDraft);
  });
  await act(async () => renderer.update(input('second')));
  expect(mockSetDraft).not.toHaveBeenCalled();
  expect(firstBuffer).not.toHaveBeenCalled();
  expect(mockDraft).toBe(mention);
  expect(renderer.root.findByType('TextSurface' as never).props.placeholder).toBe(
    'skills.create.hint',
  );

  await act(async () => renderer.update(input('third')));
  expect(mockSetDraft).toHaveBeenCalledTimes(1);
  expect(mockDraft).not.toContain('skill://');
});

test('forgets temporary model, parallel, and SSH choices on a same-Agent session switch', async () => {
  mockAgentModel = 'p::default';
  mockSshAvailable = true;
  const input = (sshDraftId: string) => (
    <ChatInput agentId="a" sshDraftId={sshDraftId} controls={{ ...mockControls } as never} />
  );
  const menu = () => renderer.root.findByType('TextSurface' as never).props.leadingAction.props;
  await act(async () => {
    renderer = create(input('first'));
  });
  await act(async () => {
    mockPickerApi.selectModel('p::picked');
    menu().onPickSsh();
    mockPickerApi.setReplyModels(['p::picked', 'p::parallel']);
  });
  expect(mockPickerApi.selectedModelId).toBe('p::picked');
  expect(mockPickerApi.replyModels).toEqual(['p::picked', 'p::parallel']);
  expect(menu().sshContextId).toBe('draft:first');

  mockSessionKey = 1;
  await act(async () => renderer.update(input('second')));
  expect(mockPickerApi.selectedModelId).toBe('p::default');
  expect(mockPickerApi.replyModels).toBeNull();
  expect(menu().sshContextId).toBe('draft:second');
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
