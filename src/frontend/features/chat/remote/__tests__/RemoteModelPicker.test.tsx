import { BottomSheet, Button, Composer } from '@cherrystudio/ui/components';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { type AgentRef, ConversationReadError } from '@/frontend/appShell/conversation';
import { RemoteModelPicker } from '@/frontend/appShell/conversation/remote';
import { useRemoteModels } from '@/frontend/appShell/conversation/remote/useRemoteModelCatalog';
import {
  ComposerModelPillButton,
  ComposerSurface,
  type useComposerAttachments,
  useComposerEvents,
} from '@/frontend/components/Composer';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import { ModelPickerList } from '@/frontend/components/ModelPicker';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { conversationFailureKey } from '../../runtime/conversationFailure';
import { RemoteComposer } from '../RemoteComposer';
import { UndeliveredMessageRow } from '../UndeliveredMessageRow';

const mockText = createComposerValue('');
const mockToastShow = jest.fn();
let mockAttachments: ReturnType<typeof useComposerAttachments> = [];
jest.mock('@/frontend/components/Composer', () => ({
  ComposerSurface: jest.fn(({ children }: { children: ReactNode }) => children),
  ComposerModelPillButton: jest.fn(() => null),
  ComposerAttachments: () => null,
  useComposerAttachments: () => mockAttachments,
  useComposerHasSendableContent: () => {
    const React = jest.requireActual<typeof import('react')>('react');
    return React.useSyncExternalStore(mockText.subscribe, () => Boolean(mockText.get().trim()));
  },
  useComposerActions: () => ({}),
  useComposerEvents: jest.fn(),
  useComposerIsSubmitting: () => false,
  useComposerPresentationActions: () => ({ runInputReplacement: (fn: () => void) => fn() }),
}));
jest.mock('../../components/ChatInput/ChatInputSurface', () => ({
  ChatInputAccessories: () => null,
  ChatInputSurface: ({
    secondaryAction,
    trailingAction,
  }: {
    secondaryAction: ReactNode;
    trailingAction?: ReactNode;
  }) => (
    <>
      {secondaryAction}
      {trailingAction}
    </>
  ),
}));
jest.mock('../RemoteComposerMenu', () => ({ RemoteComposerMenu: () => null }));
jest.mock('../RemoteInputQueue', () => ({ RemoteInputQueue: () => null }));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFocusedBackPress: () => undefined,
}));
jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({}) }));
jest.mock('@/frontend/data/hooks', () => ({ useAutoLoadNextPage: () => undefined }));
jest.mock('@/frontend/appShell/conversation/remote/useRemoteModelCatalog', () => ({
  useRemoteModels: jest.fn(),
}));
jest.mock('@/frontend/appShell/conversation/remote', () => ({
  ...jest.requireActual('@/frontend/appShell/conversation/remote/remoteControls'),
  ...jest.requireActual('@/frontend/appShell/conversation/remote/remoteControlsPresentation'),
  ...jest.requireActual('@/frontend/appShell/conversation/remote/remoteModelDisplay'),
  ...jest.requireActual('@/frontend/appShell/conversation/remote/RemoteModelPicker'),
  useRemoteDraftAttachmentRecovery: () => undefined,
  useRemoteDraftPromotion: () => undefined,
}));
jest.mock('@/frontend/components/ModelPicker', () => ({
  ...jest.requireActual('@/frontend/components/ModelPicker/components/ModelPickerSheet'),
  ...jest.requireActual('@/frontend/components/ModelPicker/utils/modelPickerListItems'),
  ModelPickerList: jest.fn(() => null),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  ComposerNotice: jest.requireActual('@cherrystudio/ui/components').ComposerNotice,

  SheetContent: jest.requireActual('@cherrystudio/ui/components').SheetContent,

  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  EmptyIllustration: () => null,

  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
  useSearchablePickerSheet: jest.requireActual('@cherrystudio/ui/components')
    .useSearchablePickerSheet,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  EffortPicker: Object.assign(
    ({
      children,
      enabled,
      onChange,
      options,
      value,
    }: {
      children: ReactNode;
      enabled?: boolean;
      onChange: (value: string) => void;
      options: readonly { label: string; value: string }[];
      value: string;
    }) => {
      const React = jest.requireActual('react');
      return React.createElement(
        'EffortPickerMock',
        { enabled, onChange, options, value },
        children,
      );
    },
    {
      Trigger: ({ testID }: { testID?: string }) => {
        const React = jest.requireActual('react');
        return React.createElement('EffortTriggerMock', { testID });
      },
    },
  ),
  Composer: { ExpansionMeasure: ({ children }: { children: ReactNode }) => children },
  useToast: () => ({ toast: { show: mockToastShow } }),
  BottomSheet: ({
    open,
    children,
    footer,
  }: {
    open: boolean;
    children: ReactNode;
    footer?: ReactNode;
  }) =>
    open ? (
      <>
        {children}
        {footer}
      </>
    ) : null,
  Button: Object.assign(
    ({
      disabled,
      onPress,
      children,
    }: {
      disabled?: boolean;
      onPress(): void;
      children: ReactNode;
    }) => {
      const { Text } = jest.requireActual('react-native');
      return (
        <Text
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          onPress={disabled ? undefined : onPress}
        >
          {children}
        </Text>
      );
    },
    { Label: ({ children }: { children: ReactNode }) => children },
  ),
  SearchField: () => null,
  ContentState: { Empty: () => null, Loading: () => null, Error: () => null },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params?.reason ? `${key}:${params.reason}` : key,
  }),
}));

const first = { providerId: 'a', providerName: 'First', modelId: 'chat', name: 'Chat' };
const second = { ...first, providerId: 'b', providerName: 'Second' };
const agent = 'desktop-agent' as AgentRef;
let screen: ReactTestRenderer;
const select = jest.fn();
const fetchNextPage = jest.fn();
function render(props: Partial<ComponentProps<typeof RemoteModelPicker>> = {}) {
  const element = (
    <RemoteModelPicker agent={agent} open onClose={jest.fn()} onSelect={select} {...props} />
  );
  act(() => {
    screen = create(element);
  });
}
function list() {
  return screen.root.findByType(ModelPickerList).props as ComponentProps<typeof ModelPickerList>;
}
beforeEach(() => {
  mockText.set('');
  mockAttachments = [];
  jest.clearAllMocks();
  jest.mocked(useRemoteModels).mockReturnValue({
    data: { pages: [{ items: [first] }, { items: [first, second] }] },
    isSuccess: true,
    isEnabled: true,
    hasNextPage: true,
    fetchNextPage,
  } as unknown as ReturnType<typeof useRemoteModels>);
});
afterEach(() => act(() => screen.unmount()));

test('uses desktop identity across providers and overlapping pages without a synthetic follow-default row', () => {
  render({ defaultModelIdentity: first, selected: second });
  const { listItems, selectedModelId, onPressRow, onEndReached } = list();
  const choices = listItems.filter((item) => item.type === 'model');
  expect(choices.map((item) => item.name)).toEqual(['Chat', 'Chat']);
  expect(listItems.filter((item) => item.type === 'groupHeader').map((item) => item.title)).toEqual(
    ['First', 'Second'],
  );
  expect(selectedModelId).toBe(choices[1].key);
  act(() => onPressRow(choices[1].key));
  expect(select).toHaveBeenLastCalledWith(second);
  act(() => onPressRow(choices[0].key));
  expect(select).toHaveBeenLastCalledWith(first);
  act(() => onEndReached?.());
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  act(() => screen.root.findByType(SearchRow).props.onChangeText('Second'));
  expect(useRemoteModels).toHaveBeenLastCalledWith(agent, 'Second', true);

  // Without an explicit session override, the picker highlights the agent default model directly.
  act(() => {
    screen.update(
      <RemoteModelPicker
        agent={agent}
        defaultModelIdentity={first}
        onClose={jest.fn()}
        onSelect={select}
        open
      />,
    );
  });
  expect(list().selectedModelId).toBe(choices[0].key);
});

test('passes agentAvatarUri and alias icon hints to local-agent native models and rail headers only', () => {
  const nativeDefault = {
    providerId: 'local-agent:claude',
    providerName: 'Claude Code',
    modelId: 'default',
    name: 'Default',
  };
  const nativeSonnet = {
    providerId: 'local-agent:claude',
    providerName: 'Claude Code',
    modelId: 'sonnet',
    name: 'Claude Sonnet',
  };
  const gatewayModel = {
    providerId: 'openai',
    providerName: 'OpenAI',
    modelId: 'gpt-5.4',
    name: 'GPT-5.4',
  };
  jest.mocked(useRemoteModels).mockReturnValue({
    data: { pages: [{ items: [nativeDefault, nativeSonnet, gatewayModel] }] },
    isSuccess: true,
    isEnabled: true,
    hasNextPage: false,
    fetchNextPage,
  } as unknown as ReturnType<typeof useRemoteModels>);

  render({ agentAvatarUri: 'file:///cache/claude.webp' });
  const { listItems } = list();
  const headers = listItems.filter((item) => item.type === 'groupHeader');
  expect(headers[0].provider.avatarUri).toBe('file:///cache/claude.webp');
  expect(headers[1].provider.avatarUri).toBeUndefined();

  const models = listItems.filter((item) => item.type === 'model');
  expect(models[0].avatar).toEqual(
    expect.objectContaining({
      builtinOnly: true,
      fallbackAvatarUri: 'file:///cache/claude.webp',
    }),
  );
  expect(models[1].avatar).toEqual(
    expect.objectContaining({
      builtinOnly: true,
      iconModelId: 'claude',
      fallbackAvatarUri: 'file:///cache/claude.webp',
    }),
  );
  expect(models[2].avatar).toEqual({
    model: gatewayModel,
    builtinOnly: true,
  });
});

test('recovery keeps selection provisional until Resend and drops it on close', () => {
  const view = (open: boolean) => (
    <RemoteModelPicker
      agent={agent}
      open={open}
      onClose={close}
      onSelect={select}
      confirmLabel="Resend"
    />
  );
  const close = () => screen.update(view(false));
  act(() => {
    screen = create(view(true));
  });
  expect(screen.root.findByType(Button).props.disabled).toBe(true);
  const key = list().listItems.find(
    (item) => item.type === 'model' && item.avatar?.model.providerId === 'b',
  )!.key;
  act(() => list().onPressRow(key));
  expect(screen.root.findByType(Button).props.disabled).toBe(false);
  expect(select).not.toHaveBeenCalled();
  act(() => screen.root.findByType(BottomSheet).props.onClose());
  expect(useRemoteModels).toHaveBeenLastCalledWith(agent, '', false);
  expect(select).not.toHaveBeenCalled();
  act(() => screen.update(view(true)));
  expect(list().selectedModelId).toBeNull();
  expect(screen.root.findByType(Button).props.disabled).toBe(true);
  act(() => list().onPressRow(key));
  act(() => screen.root.findByType(Button).props.onPress());
  expect(select).toHaveBeenCalledWith(second);
});

test('remote composer only updates sendability across empty and non-empty edits', () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  const ready = {
    sessionModelSelection: true,
    start: { availability: { state: 'enabled' } },
  } as NonNullable<Props['draftState']>;
  act(() => {
    screen = create(
      <RemoteComposer
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        hasSession={false}
        draftId={'d' as Props['draftId']}
        draftKey="draft:d"
        selectedModel={undefined}
        setModel={jest.fn()}
        draftState={ready}
        draftError={false}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
        workspaceProgress={undefined}
        supportsAttachments={false}
        onSelectWorkspace={jest.fn()}
      />,
    );
  });
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(false);
  act(() => mockText.set('D'));
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(true);
  jest.mocked(ComposerSurface).mockClear();

  act(() => mockText.set('Draft'));
  expect(ComposerSurface).not.toHaveBeenCalled();

  act(() => mockText.set(''));
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(false);
});

test('measures the undelivered row and draft error together outside the input surface', () => {
  act(() => {
    screen = create(
      <RemoteComposer
        hasSession={false}
        draftKey="draft:d"
        draftId={'d' as ComponentProps<typeof RemoteComposer>['draftId']}
        selectedModel={undefined}
        setModel={jest.fn()}
        draftState={undefined}
        draftError
        workspaces={{ items: [] } as unknown as ComponentProps<typeof RemoteComposer>['workspaces']}
        workspaceProgress={undefined}
        supportsAttachments={false}
        onSelectWorkspace={jest.fn()}
      />,
    );
  });
  const banners = screen.root.findByType(Composer.ExpansionMeasure);
  expect(banners.findAllByType(UndeliveredMessageRow)).toHaveLength(1);
  expect(banners.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toBe(
    'remoteAgent.loadFailed',
  );
  expect(banners.findAllByType(ComposerSurface)).toHaveLength(0);
});

test('remote composer retains the full-height picker through closing while its new model draft is unresolved', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  const ready = {
    sessionModelSelection: true,
    inputPolicy: { attachments: false },
    start: { availability: { state: 'enabled' } },
  } as NonNullable<Props['draftState']>;
  function DraftComposer() {
    const [model, setModel] = useState<typeof second>();
    return (
      <RemoteComposer
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        hasSession={false}
        draftId={'d' as Props['draftId']}
        draftKey="draft:d"
        selectedModel={model}
        setModel={setModel}
        draftState={model ? undefined : ready}
        draftError={false}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
        workspaceProgress={undefined}
        supportsAttachments={false}
        onSelectWorkspace={jest.fn()}
      />
    );
  }
  act(() => {
    screen = create(<DraftComposer />);
  });
  act(() => screen.root.findByType(ComposerModelPillButton).props.onPress());
  act(() => screen.root.findByType(SearchRow).props.onFocus?.());
  const sheet = screen.root.findByType(BottomSheet);
  expect(sheet.props.size).toBe('full');
  const picker = list();
  const row = picker.listItems.find(
    (item) => item.type === 'model' && item.avatar?.model.providerId === 'b',
  )!;
  act(() => picker.onPressRow(row.key));
  expect(screen.root.findByType(BottomSheet)).toBe(sheet);
  expect(sheet.props.open).toBe(false);
  act(() => sheet.props.onClosed());
  expect(screen.root.findAllByType(BottomSheet)).toHaveLength(0);
});

test('an older desktop asks for confirmation before resending with the default, without requesting its model catalog', async () => {
  type Message = NonNullable<ComponentProps<typeof UndeliveredMessageRow>['message']>;
  const execute = jest.fn().mockResolvedValue({ state: 'pending' });
  const ordinaryResend = jest.fn();
  const message: Message = {
    id: 'old' as Message['id'],
    input: { parts: [{ type: 'text', text: 'original text' }] },
    state: 'interrupted',
    resend: { availability: { state: 'enabled' }, execute: ordinaryResend },
    discard: jest.fn(),
    resendWithModel: { agent, defaultOnly: true, availability: { state: 'enabled' }, execute },
  };
  act(() => {
    screen = create(<UndeliveredMessageRow message={message} onEdit={jest.fn()} />);
  });
  const button = (label: string) =>
    screen.root
      .findAllByType(Button)
      .find(
        (node) =>
          node.props.children === label ||
          (node.props.children as { props?: { children?: unknown } } | undefined)?.props
            ?.children === label,
      )!;
  act(() => void button('remoteAgent.followAgentModel').props.onPress());
  act(() => screen.root.findByType(BottomSheet).props.onClose());
  expect(execute).not.toHaveBeenCalled();
  act(() => void button('remoteAgent.followAgentModel').props.onPress());
  await act(async () => button('remoteAgent.undelivered.resend').props.onPress());
  expect(execute).toHaveBeenCalledWith(undefined);
  expect(ordinaryResend).not.toHaveBeenCalled();
  expect(useRemoteModels).not.toHaveBeenCalled();
});

test('RemoteComposer stages attachments and sends for an Agent with configuration unavailable', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  type DraftState = NonNullable<Props['draftState']>;
  const text = 'Hello PC';
  mockText.set(text);
  const stage = jest.fn();
  const execute = jest.fn().mockResolvedValue({ state: 'pending', operationId: 'op-1' });
  const enabled = { state: 'enabled' } as const;
  const ready: DraftState = {
    sessionModelSelection: true,
    inputPolicy: { attachments: true, pluginReferences: false, modelSelection: true },
    start: { availability: enabled, execute },
    attachmentPreparation: { stage },
  };
  const file = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'image.png',
    mediaType: 'image/png',
  };
  const attachment = {
    ...file,
    id: 'local-file',
    kind: 'image',
    status: 'ready',
    uri: 'file:///image.png',
  } as const;
  const composer = (state: DraftState) => (
    <RemoteComposer
      agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'unavailable' }}
      hasSession={false}
      draftId={'d' as Props['draftId']}
      draftKey="draft:d"
      selectedModel={undefined}
      setModel={jest.fn()}
      draftState={state}
      draftError={false}
      preparation={state?.attachmentPreparation}
      undelivered={state?.undelivered}
      upload={state?.upload}
      workspaces={{ items: [] } as unknown as Props['workspaces']}
      workspaceProgress={undefined}
      supportsAttachments
      onSelectWorkspace={jest.fn()}
    />
  );
  act(() => {
    screen = create(composer(ready));
  });

  act(() => {
    mockAttachments = [attachment];
    jest.mocked(useComposerEvents).mock.lastCall![0].onAttachmentsChange!(mockAttachments);
    screen.update(composer(ready));
  });
  expect(stage).toHaveBeenCalledTimes(1);
  expect(stage).toHaveBeenCalledWith([file]);
  expect(screen.root.findByType(ComposerModelPillButton).props.disabled).toBe(true);
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(false);

  act(() =>
    screen.update(
      composer({
        ...ready,
        attachmentPreparation: {
          stage,
          draft: {
            id: 'selection',
            key: 'draft:d',
            sessionId: 'created',
            items: [{ ...file, attachmentId: 'uploaded', sent: 1, total: 1, state: 'ready' }],
          },
        },
      }),
    ),
  );
  const { canSend, onSend } = screen.root.findByType(ComposerSurface).props as ComponentProps<
    typeof ComposerSurface
  >;
  expect(canSend).toBe(true);
  await act(async () => {
    await onSend({ text, attachments: [attachment] });
  });
  expect(execute).toHaveBeenCalledWith({
    parts: [
      { type: 'text', text },
      {
        type: 'file',
        fileEntryId: file.fileEntryId,
        filename: file.name,
        mediaType: file.mediaType,
      },
    ],
  });
});

test('RemoteComposer stages locally ready draft attachments once attachmentPreparation becomes available', () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  type DraftState = NonNullable<Props['draftState']>;
  const text = 'Hello PC';
  mockText.set(text);
  const stage = jest.fn();
  const baseState: DraftState = {
    sessionModelSelection: true,
    inputPolicy: { attachments: true, pluginReferences: false, modelSelection: true },
    start: { availability: { state: 'enabled' }, execute: jest.fn() },
  };
  const readyFile = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'image.png',
    mediaType: 'image/png',
  };
  const readyAttachment = {
    ...readyFile,
    id: 'local-file',
    kind: 'image',
    status: 'ready',
    uri: 'file:///image.png',
  } as const;
  const importingAttachment = {
    id: 'importing-file',
    kind: 'image',
    status: 'importing',
    uri: 'file:///importing.png',
    name: 'importing.png',
    mediaType: 'image/png',
  } as const;
  const composer = (state: DraftState) => (
    <RemoteComposer
      agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'unavailable' }}
      hasSession={false}
      draftId={'d' as Props['draftId']}
      draftKey="draft:d"
      selectedModel={undefined}
      setModel={jest.fn()}
      draftState={state}
      draftError={false}
      preparation={state?.attachmentPreparation}
      undelivered={state?.undelivered}
      upload={state?.upload}
      workspaces={{ items: [] } as unknown as Props['workspaces']}
      workspaceProgress={undefined}
      supportsAttachments={Boolean(state.attachmentPreparation)}
      onSelectWorkspace={jest.fn()}
    />
  );

  act(() => {
    screen = create(composer(baseState));
  });

  act(() => {
    mockAttachments = [readyAttachment, importingAttachment];
    jest.mocked(useComposerEvents).mock.lastCall![0].onAttachmentsChange!(mockAttachments);
    screen.update(composer(baseState));
  });
  expect(stage).not.toHaveBeenCalled();
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(false);

  act(() => {
    screen.update(composer({ ...baseState, attachmentPreparation: { stage } }));
  });
  expect(stage).toHaveBeenCalledTimes(1);
  expect(stage).toHaveBeenCalledWith([readyFile]);

  act(() => {
    mockAttachments = [readyAttachment];
    screen.update(
      composer({
        ...baseState,
        attachmentPreparation: {
          stage,
          draft: {
            id: 'selection',
            key: 'draft:d',
            sessionId: 'created',
            items: [
              {
                ...readyFile,
                attachmentId: 'uploaded',
                sent: 1,
                total: 1,
                state: 'ready',
              },
            ],
          },
        },
      }),
    );
  });
  expect(stage).toHaveBeenCalledTimes(1);
  expect(screen.root.findByType(ComposerSurface).props.canSend).toBe(true);
});

test('UndeliveredMessageRow and conversationFailureKey distinguish missing Agent model from other target-unavailable errors', () => {
  type Message = NonNullable<ComponentProps<typeof UndeliveredMessageRow>['message']>;
  const noModelFailure = {
    code: 'agent-model-required' as const,
    retry: 'revise-input' as const,
  };
  const genericUnavailableFailure = {
    code: 'target-unavailable' as const,
    retry: 'revise-input' as const,
    detail: { code: 'TARGET_UNAVAILABLE', message: 'Workspace is currently locked' },
  };

  expect(conversationFailureKey(noModelFailure)).toBe('remoteAgent.agentNoModel');
  expect(conversationFailureKey(genericUnavailableFailure)).toBe('remoteAgent.targetUnavailable');

  const noModelMessage: Message = {
    id: 'm1' as Message['id'],
    input: { parts: [{ type: 'text', text: 'hello' }] },
    state: 'rejected',
    failure: noModelFailure,
    resend: { availability: { state: 'enabled' }, execute: jest.fn() },
    discard: jest.fn(),
  };
  act(() => {
    screen = create(<UndeliveredMessageRow message={noModelMessage} onEdit={jest.fn()} />);
  });
  const noModelTexts = screen.root
    .findAllByType('Text' as never)
    .map((node) => node.props.children);
  expect(noModelTexts).toContain('remoteAgent.undelivered.summary:remoteAgent.agentNoModel');
  expect(
    screen.root.findAllByProps({ testID: 'undelivered-message-resend' }).length,
  ).toBeGreaterThan(0);

  const genericMessage: Message = {
    ...noModelMessage,
    id: 'm2' as Message['id'],
    failure: genericUnavailableFailure,
  };
  act(() => {
    screen.update(<UndeliveredMessageRow message={genericMessage} onEdit={jest.fn()} />);
  });
  const genericTexts = screen.root
    .findAllByType('Text' as never)
    .map((node) => node.props.children);
  expect(genericTexts).toContain(
    'remoteAgent.undelivered.summary:remoteAgent.undelivered.reason.agentUnavailable',
  );
});

test('RemoteComposer allows sending while an execution is cancellable when desktop provides a send target', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  mockText.set('Next question');
  const enabledSend: Props['send'] = { availability: { state: 'enabled' }, execute: jest.fn() };
  const cancelAction: Props['cancel'] = { availability: { state: 'enabled' }, execute: jest.fn() };

  act(() => {
    screen = create(
      <RemoteComposer
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        hasSession
        send={enabledSend}
        cancel={cancelAction}
        draftKey="session:s1"
        selectedModel={undefined}
        setModel={jest.fn()}
        draftState={undefined}
        draftError={false}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
        workspaceProgress={undefined}
        supportsAttachments={false}
        onSelectWorkspace={jest.fn()}
      />,
    );
  });

  const surfaceProps = screen.root.findByType(ComposerSurface).props;
  expect(surfaceProps.streaming).toBe(true);
  expect(surfaceProps.canSend).toBe(true);
  expect(surfaceProps.allowFollowUp).toBe(true);
  await act(async () => surfaceProps.onStop());
  expect(cancelAction.execute).toHaveBeenCalledTimes(1);
  expect(enabledSend.execute).not.toHaveBeenCalled();

  // When desktop has not granted an idle send target, stay strictly stop-only.
  const busySend: Props['send'] = {
    availability: { state: 'disabled', reason: 'busy' },
    execute: jest.fn(),
  };
  act(() => {
    screen.update(
      <RemoteComposer
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        hasSession
        send={busySend}
        cancel={cancelAction}
        draftKey="session:s1"
        selectedModel={undefined}
        setModel={jest.fn()}
        draftState={undefined}
        draftError={false}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
        workspaceProgress={undefined}
        supportsAttachments={false}
        onSelectWorkspace={jest.fn()}
      />,
    );
  });

  const busySurfaceProps = screen.root.findByType(ComposerSurface).props;
  expect(busySurfaceProps.streaming).toBe(true);
  expect(busySurfaceProps.canSend).toBe(false);
  expect(busySurfaceProps.allowFollowUp).toBe(false);
  await act(async () => busySurfaceProps.onStop());
  expect(cancelAction.execute).toHaveBeenCalledTimes(2);
  expect(busySend.execute).not.toHaveBeenCalled();
});

test('RemoteModelPicker forwards providerIconHint and supported capability badges', () => {
  const gatewayModel = {
    providerId: 'custom-provider',
    providerName: 'OpenAI',
    modelId: 'gpt-5.4',
    name: 'GPT-5.4',
    source: 'cherry' as const,
    capabilities: ['image-recognition', 'reasoning'] as const,
    providerIconHint: 'openai',
  };
  jest.mocked(useRemoteModels).mockReturnValue({
    data: { pages: [{ items: [gatewayModel] }] },
    isSuccess: true,
    isEnabled: true,
    hasNextPage: false,
    fetchNextPage,
  } as unknown as ReturnType<typeof useRemoteModels>);

  render();
  const { listItems } = list();
  const header = listItems.find((item) => item.type === 'groupHeader')!;
  expect(header.provider.presetProviderId).toBe('openai');
  expect(header.provider.logoKey).toBe('openai');
  const row = listItems.find((item) => item.type === 'model')!;
  expect(row.badges).toEqual(['vision']);
});

test('RemoteComposer supports existing-session model switching and effort control when desktop advertises controls', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  const setSessionModel = {
    availability: { state: 'enabled' as const },
    execute: jest.fn().mockResolvedValue({ state: 'applied' }),
  };
  const setSessionEffort = {
    availability: { state: 'enabled' as const },
    execute: jest.fn().mockResolvedValue({ state: 'applied' }),
  };

  act(() => {
    screen = create(
      <RemoteComposer
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        controls={{
          modelSelection: 'selectable',
          model: { providerId: 'a', modelId: 'chat', name: 'Chat' },
          effort: {
            controlId: 'thought-level',
            modelId: 'chat',
            currentValue: 'medium',
            application: 'session',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'medium', name: 'Medium' },
              { value: 'high', name: 'High' },
            ],
          },
        }}
        draftError={false}
        draftKey="session:s1"
        draftState={undefined}
        hasSession
        onSelectWorkspace={jest.fn()}
        selectedModel={undefined}
        setModel={jest.fn()}
        setSessionEffort={setSessionEffort}
        setSessionModel={setSessionModel}
        supportsAttachments={false}
        workspaceProgress={undefined}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
      />,
    );
  });

  // Model pill is rendered and opens RemoteModelPicker to call setSessionModel
  expect(screen.root.findByType(ComposerModelPillButton).props.label).toBe('Chat');
  act(() => screen.root.findByType(ComposerModelPillButton).props.onPress());
  const picker = list();
  const secondRow = picker.listItems.find(
    (item) => item.type === 'model' && item.avatar?.model.providerId === 'b',
  )!;
  await act(async () => {
    picker.onPressRow(secondRow.key);
  });
  expect(setSessionModel.execute).toHaveBeenCalledWith({ providerId: 'b', modelId: 'chat' });

  // Effort trigger is rendered and slider change invokes setSessionEffort
  expect(
    screen.root.findAllByProps({ testID: 'remote-composer-effort-gauge' }).length,
  ).toBeGreaterThan(0);
  const effortOverlay = screen.root.findByType('EffortPickerMock' as never);
  expect(effortOverlay.props.value).toBe('medium');
  await act(async () => {
    effortOverlay.props.onChange('high');
  });
  expect(setSessionEffort.execute).toHaveBeenCalledWith({
    controlId: 'thought-level',
    value: 'high',
    modelId: 'chat',
  });
});

test('RemoteComposer enqueues follow-ups while running when desktop supports followups', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  mockText.set('Queued follow-up');
  const busySend: Props['send'] = {
    availability: { state: 'disabled', reason: 'busy' },
    execute: jest.fn(),
  };
  const cancelAction: Props['cancel'] = { availability: { state: 'enabled' }, execute: jest.fn() };
  const enqueue = {
    availability: { state: 'enabled' as const },
    execute: jest.fn().mockResolvedValue({ state: 'applied' }),
  };
  const noopAction = {
    availability: { state: 'enabled' as const },
    execute: jest.fn().mockResolvedValue({ state: 'applied' }),
  };

  act(() => {
    screen = create(
      <RemoteComposer
        activeExecutionId="exec-42"
        agent={{ ref: agent, id: 'a', name: 'Agent', configuration: 'available' }}
        cancel={cancelAction}
        draftError={false}
        draftKey="session:s1"
        draftState={undefined}
        followupActions={{
          enqueue,
          steer: noopAction,
          reorder: noopAction,
          withdraw: noopAction,
        }}
        followupsSummary={{
          revision: '1',
          count: 0,
          paused: false,
          persistence: 'durable',
          canPause: true,
          canSteer: true,
        }}
        hasSession
        onSelectWorkspace={jest.fn()}
        selectedModel={undefined}
        send={busySend}
        sessionId="s1"
        setModel={jest.fn()}
        supportsAttachments={false}
        workspaceProgress={undefined}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
      />,
    );
  });

  const surfaceProps = screen.root.findByType(ComposerSurface).props;
  expect(surfaceProps.streaming).toBe(true);
  expect(surfaceProps.canSend).toBe(true);
  expect(surfaceProps.allowFollowUp).toBe(true);

  await act(async () => {
    await surfaceProps.onSend({ text: 'Queued follow-up', attachments: [] });
  });
  expect(enqueue.execute).toHaveBeenCalledWith({
    parts: [{ type: 'text', text: 'Queued follow-up' }],
    mode: 'queue',
    expectedExecutionId: 'exec-42',
  });
  expect(busySend.execute).not.toHaveBeenCalled();
});

test('RemoteComposer keeps EffortPicker enabled while coalescing rapid effort updates and forwards draft effort at send time', async () => {
  type Props = ComponentProps<typeof RemoteComposer>;
  mockText.set('Hello');
  const firstUpdate = Promise.withResolvers<{ state: 'applied'; value: undefined }>();
  const setSessionEffort: Props['setSessionEffort'] = {
    availability: { state: 'enabled' },
    execute: jest
      .fn()
      .mockImplementationOnce(() => firstUpdate.promise)
      .mockResolvedValue({ state: 'applied', value: undefined }),
  };

  act(() => {
    screen = create(
      <RemoteComposer
        agent={{
          ref: agent,
          id: 'a',
          name: 'Codex',
          agentType: 'local',
          configuration: 'available',
        }}
        controls={{
          effort: {
            controlId: 'thought-level',
            currentValue: 'low',
            application: 'session',
            modelId: 'gpt-5',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'medium', name: 'Medium' },
              { value: 'high', name: 'High' },
            ],
          },
        }}
        draftError={false}
        draftKey="session:s1"
        draftState={undefined}
        hasSession
        onSelectWorkspace={jest.fn()}
        selectedModel={undefined}
        setModel={jest.fn()}
        setSessionEffort={setSessionEffort}
        supportsAttachments={false}
        workspaceProgress={undefined}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
      />,
    );
  });

  const effortOverlay = screen.root.findByType('EffortPickerMock' as never);
  act(() => {
    effortOverlay.props.onChange('medium');
  });
  // EffortPicker stays enabled while the first update is in flight, and rapid changes coalesce.
  expect(screen.root.findByType('EffortPickerMock' as never).props.enabled).toBe(true);
  expect(screen.root.findByType('EffortPickerMock' as never).props.value).toBe('medium');
  act(() => {
    screen.root.findByType('EffortPickerMock' as never).props.onChange('high');
  });
  expect(setSessionEffort.execute).toHaveBeenCalledTimes(1);

  await act(async () => {
    firstUpdate.resolve({ state: 'applied', value: undefined });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(setSessionEffort.execute).toHaveBeenCalledTimes(2);
  expect(setSessionEffort.execute).toHaveBeenLastCalledWith({
    controlId: 'thought-level',
    value: 'high',
    modelId: 'gpt-5',
  });

  // Draft sends forward active draftEffortSelection without rebuilding the draft.
  const startExecute = jest.fn().mockResolvedValue({ state: 'applied', value: {} });
  act(() => {
    screen.update(
      <RemoteComposer
        agent={{
          ref: agent,
          id: 'a',
          name: 'Codex',
          agentType: 'local',
          configuration: 'available',
        }}
        draftEffortSelection={{ controlId: 'thought-level', value: 'high', modelId: 'gpt-5' }}
        draftEffortValue="high"
        draftError={false}
        draftId={'draft-1' as Props['draftId']}
        draftKey="draft:draft-1"
        draftState={{
          sessionModelSelection: true,
          agentControls: true,
          inputPolicy: { attachments: false, pluginReferences: false, modelSelection: true },
          start: { availability: { state: 'enabled' }, execute: startExecute },
        }}
        hasSession={false}
        onSelectWorkspace={jest.fn()}
        selectedModel={{
          providerId: 'local-agent:codex',
          providerName: 'Codex',
          modelId: 'gpt-5',
          name: 'GPT-5',
          effort: {
            controlId: 'thought-level',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'high', name: 'High' },
            ],
          },
        }}
        setModel={jest.fn()}
        supportsAttachments={false}
        workspaceProgress={undefined}
        workspaces={{ items: [] } as unknown as Props['workspaces']}
      />,
    );
  });
  await act(async () => {
    await screen.root.findByType(ComposerSurface).props.onSend({ text: 'Hello', attachments: [] });
  });
  expect(startExecute).toHaveBeenCalledWith({
    parts: [{ type: 'text', text: 'Hello' }],
    remoteEffort: { controlId: 'thought-level', value: 'high', modelId: 'gpt-5' },
  });
});

test('UndeliveredMessageRow disables discard for retired sources and catches synchronous discard errors', () => {
  type Message = NonNullable<ComponentProps<typeof UndeliveredMessageRow>['message']>;
  const discard = jest
    .fn()
    .mockImplementationOnce(() => {
      throw new ConversationReadError({ code: 'retired', retry: 'none' });
    })
    .mockImplementationOnce(() => {
      throw new Error('unexpected');
    });
  const baseMessage: Message = {
    id: 'm-discard' as Message['id'],
    input: { parts: [{ type: 'text', text: 'hello' }] },
    state: 'rejected',
    resend: { availability: { state: 'enabled' }, execute: jest.fn() },
    discard,
  };
  act(() => {
    screen = create(<UndeliveredMessageRow message={baseMessage} onEdit={jest.fn()} />);
  });
  const inlineDiscard = () =>
    screen.root
      .findAllByType(Button)
      .find((node) => node.props.accessibilityLabel === 'remoteAgent.undelivered.discard')!;
  const sheetDiscard = () =>
    screen.root
      .findAllByType(Button)
      .find((node) => node.props.children === 'remoteAgent.undelivered.discard')!;

  expect(inlineDiscard().props.disabled).toBe(false);
  expect(() => {
    act(() => inlineDiscard().props.onPress());
  }).not.toThrow();
  expect(mockToastShow).toHaveBeenLastCalledWith({
    label: 'remoteAgent.pairAgain',
    variant: 'danger',
  });

  // Open details sheet and verify synchronous unexpected errors from sheet Discard are caught too.
  act(() => {
    screen.root.findByProps({ testID: 'undelivered-message' }).props.onDetails();
  });
  expect(sheetDiscard().props.disabled).toBe(false);
  expect(() => {
    act(() => sheetDiscard().props.onPress());
  }).not.toThrow();
  expect(screen.root.findAllByType(BottomSheet)).toHaveLength(0);
  expect(mockToastShow).toHaveBeenLastCalledWith({
    label: 'remoteAgent.loadFailed',
    variant: 'danger',
  });

  // Offline keeps discard enabled; retired/needs-repair/not-authorized disables both discard controls.
  act(() => {
    screen.update(
      <UndeliveredMessageRow
        message={{
          ...baseMessage,
          resend: { availability: { state: 'disabled', reason: 'offline' }, execute: jest.fn() },
        }}
        onEdit={jest.fn()}
      />,
    );
  });
  expect(inlineDiscard().props.disabled).toBe(false);

  for (const reason of ['retired', 'needs-repair', 'not-authorized'] as const) {
    act(() => {
      screen.update(
        <UndeliveredMessageRow
          message={{
            ...baseMessage,
            resend: { availability: { state: 'disabled', reason }, execute: jest.fn() },
          }}
          onEdit={jest.fn()}
        />,
      );
    });
    expect(inlineDiscard().props.disabled).toBe(true);
    act(() => {
      screen.root.findByProps({ testID: 'undelivered-message' }).props.onDetails();
    });
    expect(sheetDiscard().props.disabled).toBe(true);
    act(() => screen.root.findByType(BottomSheet).props.onClose());
  }
});
