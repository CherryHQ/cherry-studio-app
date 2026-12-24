import type { ComposerProps } from '@cherrystudio/ui/components';
import { type ReactNode, useEffect } from 'react';
import type { EnrichedMarkdownTextInputInstance } from 'react-native-enriched-markdown';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ComposerTestProvider } from '@/frontend/components/Composer/components/__tests__/_composerTestProvider';
import {
  useComposerActions,
  useComposerMeta,
  useComposerState,
} from '@/frontend/components/Composer/context/ComposerProvider';
import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';
import type { AgentQueuedInput, QuoteFields } from '@/shared/contracts/agent';
import { FileEntrySchema } from '@/shared/data/types/file';

import { ChatInputComposer, ChatInputSurface } from '../../ChatInputSurface';
import { toAgentInputParts } from '../../utils/agentInputParts';
import { ChatInputQueue } from '../ChatInputQueue';

const mockAlertConfirm = jest.fn();
const mockToast = jest.fn();
const mockCancel = jest.fn();
const mockSteer = jest.fn();
const mockSubmit = jest.fn();
const mockStop = jest.fn();
const mockCancelHaptics = jest.fn();
const mockLight = jest.fn();
const mockOpenFile = jest.fn();
let mockQueueSurfaceRenders = 0;
let mockEnterToSend = true;
let mockIsFocused = true;
let mockIsExecuting = true;
let mockInputs: AgentQueuedInput[];
let composer: ReturnType<typeof useComposerState>;
let actions: ReturnType<typeof useComposerActions>;
const mockFile = {
  entry: FileEntrySchema.parse({
    id: '00000000-0000-4000-8000-000000000001',
    filename: 'photo.png',
    mediaType: 'image/png',
    size: 123,
    provenance: 'imported',
    createdAt: 0,
    updatedAt: 0,
  }),
  uri: 'file:///photo.png',
};
const existingAttachment: ComposerAttachmentReady = {
  id: 'existing',
  kind: 'image',
  mediaType: 'image/png',
  name: 'existing.png',
  fileEntryId: 'existing-entry',
  status: 'ready',
  uri: 'file:///existing.png',
};

const mockFocusListeners = new Set<() => void>();
jest.mock('expo-router', () => ({
  useIsFocused: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    return useSyncExternalStore(
      (listener: () => void) => {
        mockFocusListeners.add(listener);
        return () => mockFocusListeners.delete(listener);
      },
      () => mockIsFocused,
    );
  },
}));
const mockRestoreQuote = jest.fn();
let mockQuoteFields: QuoteFields = {};
jest.mock('../../../../quotes/ChatQuoteContext', () => ({
  useChatQuoteActions: () => ({
    getFields: () => mockQuoteFields,
    restoreQuote: mockRestoreQuote,
  }),
}));
const mockQueueListeners = new Set<() => void>();
jest.mock('../../../../runtime', () => ({
  useAgentChatClient: () => ({
    client: { cancelQueuedInput: mockCancel, steerQueuedInput: mockSteer },
  }),
  useAgentQueuedInputs: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    return useSyncExternalStore(
      (listener: () => void) => {
        mockQueueListeners.add(listener);
        return () => mockQueueListeners.delete(listener);
      },
      () => mockInputs,
    );
  },
  useAgentSessionExecuting: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    return useSyncExternalStore(
      (listener: () => void) => {
        mockQueueListeners.add(listener);
        return () => mockQueueListeners.delete(listener);
      },
      () => mockIsExecuting,
    );
  },
}));
jest.mock('@cherrystudio/ui/haptics', () => ({
  cancelHaptics: () => mockCancelHaptics(),
  haptics: { light: () => mockLight(), send: jest.fn() },
}));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('@/frontend/components/Composer', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    ...jest.requireActual('@/frontend/components/Composer/context/ComposerProvider'),
    ...jest.requireActual('@/frontend/components/Composer/components/ComposerSurface'),
    // The editor is the native input boundary; the queue test exercises the
    // actual ChatInputSurface callbacks, preferences and submission owner.
    ComposerEditor: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('ChatEditor', props, children),
    ComposerEditorAccessories: ({ children }: { children?: ReactNode }) => children,
  };
});
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockEnterToSend, jest.fn()],
}));
jest.mock('../../../../voice/useDictation', () => ({
  useDictation: () => ({ state: 'idle', start: jest.fn(), stop: jest.fn() }),
}));
jest.mock('../../../../voice/useDictationAvailability', () => ({
  useDictationAvailability: () => true,
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  ContentStack: jest.requireActual('@cherrystudio/ui/layout').ContentStack,

  ...jest.requireActual('@cherrystudio/ui/layout'),
  useComposerPresentation: () => ({
    state: { isEditing: true },
    actions: { dismissInput: jest.fn() },
  }),
}));
jest.mock('@/frontend/components/Composer/hooks/useComposerSendError', () => ({
  useComposerSendError: () => jest.fn(),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  ...jest.requireActual('@/frontend/components/FileEntryPreview/FileEntryPreview'),
  ...jest.requireMock('@/frontend/components/FileEntryPreview/hooks/useResolvedFile'),
  ...jest.requireMock('@/frontend/components/FileEntryPreview/hooks/useOpenFileEntry'),
}));
jest.mock('@/frontend/components/FileEntryPreview/hooks/useResolvedFile', () => ({
  useResolvedFile: () => ({ data: mockFile, isLoading: false }),
}));
jest.mock('@/frontend/components/FileEntryPreview/hooks/useOpenFileEntry', () => ({
  useOpenFileEntry: () => ({ openFileEntry: mockOpenFile }),
}));
jest.mock('@/frontend/components/FileEntryPreview/FileEntryImage', () => ({
  FileEntryImage: () => null,
}));

jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/tactile-pressable', () =>
  jest.requireActual('@test/cherry-ui').forward('TactilePressable'),
);
jest.mock('@test/cherry-ui/disclosure', () =>
  jest.requireActual('@test/cherry-ui').forward('DisclosureContent', 'DisclosureChevron'),
);
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);
jest.mock('@test/cherry-ui/background-press-root', () => ({ BackgroundPressArea: () => null }));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Composer: Root } = jest.requireActual<typeof import('@cherrystudio/ui/components')>(
    '@cherrystudio/ui/components',
  );
  const host = (name: string) =>
    function MockControl({ children, ...props }: { children?: ReactNode }) {
      return React.createElement(name, props, children);
    };
  return {
    MessageQuote: jest.requireActual('@cherrystudio/ui/components').MessageQuote,
    RecordingControl: jest.requireActual('@cherrystudio/ui/components').RecordingControl,

    InputQueue: jest.requireActual('@cherrystudio/ui/components').InputQueue,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),
    AttachmentImage: () => null,

    CapacityMeter: jest.requireActual('@cherrystudio/ui/components').CapacityMeter,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: host('QueueButton'),
    DisclosureChevron: host('DisclosureChevron'),
    DisclosureContent: host('DisclosureContent'),
    TactilePressable: jest.requireActual('react-native').Pressable,
    Surface: ({ children, ...props }: { children?: ReactNode; testID?: string }) => {
      if (props.testID === 'chat-input-queue') mockQueueSurfaceRenders += 1;
      return React.createElement('Surface', props, children);
    },
    Composer: Object.assign((props: ComposerProps) => React.createElement(Root, props), {
      Send: Root.Send,
      EditorLeading: host('EditorLeading'),
      EditorTrailing: host('EditorTrailing'),
      EditorSecondary: host('EditorSecondary'),
    }),
    FilePreview: host('FilePreview'),
    BottomSheet: ({ children, footer, ...props }: { children?: ReactNode; footer?: ReactNode }) =>
      React.createElement('Sheet', props, children, footer),
    useAlert: () => ({ alert: { confirm: mockAlertConfirm } }),
    useToast: () => ({ toast: { show: mockToast } }),
    useComposerExpansion: () => null,
  };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const catalog = jest.requireActual<Record<string, string>>(
        '@/frontend/i18n/locales/en-us.json',
      );
      return (
        catalog[key]?.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name])) ?? key
      );
    },
  }),
}));

const longText = `${'Full queued text. '.repeat(300)}TAIL_SENTINEL`;
function input(turnId = 'turn-1'): AgentQueuedInput {
  return {
    turnId,
    assistantMessageId: `assistant-${turnId}`,
    userMessage: {
      id: `user-${turnId}`,
      sessionId: 'session-1',
      parentId: null,
      turnId,
      role: 'user',
      status: 'pending',
      modelId: null,
      inferenceSnapshot: null,
      stats: null,
      createdAt: '2026-10-27T00:00:00.000Z',
      updatedAt: '2026-10-27T00:00:00.000Z',
      parts: [
        { id: 'text-1', type: 'text', text: longText, state: 'done' },
        {
          id: 'file-1',
          type: 'file',
          fileEntryId: mockFile.entry.id,
          mediaType: 'image/png',
          filename: 'photo.png',
          purpose: 'input-attachment',
        },
        { id: 'text-2', type: 'text', text: ' After attachment\n  whitespace ', state: 'done' },
      ],
    },
  };
}
const restoredText = `${longText}\n After attachment\n  whitespace `;
let tree: ReactTestRenderer;
function createInputHandle(): EnrichedMarkdownTextInputInstance {
  return {
    focus: jest.fn(),
    blur: jest.fn(),
    measure: jest.fn(),
    measureInWindow: jest.fn(),
    measureLayout: jest.fn(),
    setValue: jest.fn(),
    setSelection: jest.fn(),
    toggleBold: jest.fn(),
    toggleItalic: jest.fn(),
    toggleUnderline: jest.fn(),
    toggleStrikethrough: jest.fn(),
    toggleSpoiler: jest.fn(),
    toggleHeading: jest.fn(),
    toggleUnorderedList: jest.fn(),
    toggleOrderedList: jest.fn(),
    indentList: jest.fn(),
    outdentList: jest.fn(),
    setLink: jest.fn(),
    insertLink: jest.fn(),
    insertText: jest.fn(),
    insertMention: jest.fn(),
    startMention: jest.fn(),
    removeLink: jest.fn(),
    copyToClipboard: jest.fn(),
    undo: jest.fn(),
    redo: jest.fn(),
    getMarkdown: jest.fn(() => Promise.resolve('')),
    getCaretRect: jest.fn(() => Promise.resolve({ x: 0, y: 0, width: 0, height: 0 })),
  };
}
function Probe() {
  const state = useComposerState();
  const composerActions = useComposerActions();
  const { inputRef } = useComposerMeta();
  useEffect(() => {
    composer = state;
    actions = composerActions;
  }, [state, composerActions]);
  useEffect(() => {
    inputRef.current = createInputHandle();
    return () => {
      inputRef.current = null;
    };
  }, [inputRef]);
  return null;
}
const NO_ATTACHMENTS: ComposerAttachmentReady[] = [];
function Harness({
  initialDraft = '',
  initialAttachments = NO_ATTACHMENTS,
}: {
  initialDraft?: string;
  initialAttachments?: ComposerAttachmentReady[];
}) {
  return (
    <ComposerTestProvider initialDraft={initialDraft} initialAttachments={initialAttachments}>
      <Probe />
      <ChatInputQueue sessionId="session-1" />
      <ChatInputComposer
        streaming={mockIsExecuting}
        onStop={mockStop}
        onSend={async (payload) => {
          await mockSubmit(toAgentInputParts(payload));
          mockInputs = [
            ...mockInputs,
            {
              ...input('resent'),
              userMessage: {
                ...input('resent').userMessage,
                parts: [{ id: 'resent-text', type: 'text', state: 'done', text: payload.text }],
              },
            },
          ];
        }}
      >
        <ChatInputSurface dictation />
      </ChatInputComposer>
    </ComposerTestProvider>
  );
}
async function render(initialDraft = '', initialAttachments: ComposerAttachmentReady[] = []) {
  await act(async () => {
    tree = create(<Harness initialDraft={initialDraft} initialAttachments={initialAttachments} />);
  });
}
function open() {
  act(() => tree.root.findByProps({ testID: 'queue-preview-turn-1' }).props.onPress());
}
async function press(testID: string) {
  await act(async () => tree.root.findByProps({ testID }).props.onPress());
}
function lastConfirmAlert() {
  const call = mockAlertConfirm.mock.calls.at(-1)?.[0] as
    | {
        title: string;
        confirmLabel: string;
        cancelLabel?: string;
        role?: string;
        onConfirm: () => Promise<void> | void;
      }
    | undefined;
  if (!call) throw new Error('Expected alert.confirm to have been called');
  return call;
}
function previewSheet() {
  return tree.root.findByType('Sheet' as never);
}
function settlePreviewClose() {
  expect(previewSheet().props.open).toBe(false);
  expect(text()).toContain(longText);
  act(() => previewSheet().props.onClosed());
  expect(tree.root.findAllByType('Sheet' as never)).toHaveLength(0);
}
function text() {
  return tree.root
    .findAll((node) => typeof node.props.children === 'string')
    .map((node) => node.props.children as string)
    .join('\n');
}
function queueCount() {
  const rows = tree.root
    .findAll(
      (node) =>
        typeof node.props.testID === 'string' && node.props.testID.startsWith('queue-preview-'),
    )
    .map((node) => node.props.testID as string);
  return String(new Set(rows).size);
}
function refresh() {
  act(() => {
    mockFocusListeners.forEach((listener) => listener());
    mockQueueListeners.forEach((listener) => listener());
    tree.update(<Harness />);
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockQueueSurfaceRenders = 0;
  mockQuoteFields = {};
  mockEnterToSend = true;
  mockIsFocused = true;
  mockIsExecuting = true;
  mockInputs = [input(), input('turn-2')];
  mockCancel.mockImplementation(async (_sessionId: string, turnId: string) => {
    mockInputs = mockInputs.filter((queued) => queued.turnId !== turnId);
    return 'withdrawn';
  });
});

it('shows the queue title and count as a button label and starts expanded', async () => {
  await render();
  const toggle = tree.root.findByProps({ testID: 'chat-input-queue-toggle' });
  const disclosure = tree.root.findByType('DisclosureContent' as never);
  expect(toggle.props.children).toBe('Queued (2)');
  expect(toggle.props.accessibilityState.expanded).toBe(true);
  expect(toggle.props.icon.props.expanded).toBe(true);
  expect(queueCount()).toBe('2');
  await press('chat-input-queue-toggle');
  expect(tree.root.findByType('DisclosureContent' as never)).toBe(disclosure);
  expect(disclosure.props.children).toBeNull();
  expect(toggle.props.accessibilityState.expanded).toBe(false);
  expect(toggle.props.icon.props.expanded).toBe(false);
  expect(queueCount()).toBe('0');
  expect(tree.root.findByProps({ testID: 'chat-input-queue-toggle' }).props.children).toBe(
    'Queued (2)',
  );
  await press('chat-input-queue-toggle');
  expect(tree.root.findByType('DisclosureContent' as never)).toBe(disclosure);
  expect(toggle.props.icon.props.expanded).toBe(true);
  expect(queueCount()).toBe('2');
});
afterEach(() => {
  act(() => tree?.unmount());
});

it('locks repeated steer clicks and retains the row until its accepted observation arrives', async () => {
  let accept!: (value: string) => void;
  mockSteer.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        accept = resolve;
      }),
  );
  await render('Draft stays');
  const button = tree.root.findByProps({ testID: 'chat-input-queue-steer-turn-1' });
  act(() => {
    button.props.onPress();
    button.props.onPress();
  });
  expect(mockSteer).toHaveBeenCalledTimes(1);
  expect(queueCount()).toBe('2');
  await act(async () => accept('accepted'));
  await press('chat-input-queue-steer-turn-1');
  expect(mockSteer).toHaveBeenCalledTimes(1);
  expect(composer.draft).toBe('Draft stays');
  expect(mockCancel).not.toHaveBeenCalled();
  mockInputs = [input('turn-2')];
  refresh();
  expect(queueCount()).toBe('1');
});

it('keeps a failed steer queued and allows retrying it', async () => {
  mockSteer.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue('accepted');
  await render();
  await press('chat-input-queue-steer-turn-1');
  expect(queueCount()).toBe('2');
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  await press('chat-input-queue-steer-turn-1');
  expect(mockSteer).toHaveBeenCalledTimes(2);
  expect(mockCancel).not.toHaveBeenCalled();
});

it('opens all full text without changing count, positions or queue, and closing changes nothing', async () => {
  await render();
  const before = JSON.stringify(mockInputs);
  expect(queueCount()).toBe('2');
  expect(text()).not.toContain('TAIL_SENTINEL');
  open();
  expect(text()).toContain(longText);
  expect(text()).toContain(' After attachment\n  whitespace ');
  for (const position of [1, 2]) {
    expect(
      tree.root.findByProps({ accessibilityLabel: `Preview queued message ${position}` }),
    ).toBeTruthy();
  }
  expect(queueCount()).toBe('2');
  const { onClose, onClosed } = previewSheet().props;
  act(() => {
    onClose();
    onClosed();
  });
  expect(tree.root.findAllByType('Sheet' as never)).toHaveLength(0);
  expect(queueCount()).toBe('2');
  expect(JSON.stringify(mockInputs)).toBe(before);
  expect(mockCancel).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});

it('keeps the same preview while the route blurs and restores it on focus', async () => {
  await render();
  open();
  const opened = previewSheet();
  mockIsFocused = false;
  refresh();
  expect(opened.props.open).toBe(false);
  act(() => opened.props.onClosed());
  expect(previewSheet()).toBe(opened);

  mockIsFocused = true;
  refresh();
  expect(opened.props.open).toBe(true);
  expect(text()).toContain(longText);
});

it('opens a supported attachment through the existing FileEntryPreview path without withdrawing or sending', async () => {
  await render();
  open();
  const before = JSON.stringify(mockInputs);
  act(() =>
    tree.root.findByProps({ testID: `queue-attachment-${mockFile.entry.id}` }).props.onPress(),
  );
  expect(mockOpenFile).toHaveBeenCalledWith(mockFile);
  expect(JSON.stringify(mockInputs)).toBe(before);
  expect(mockCancel).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});

it.each(['chat-input-queue-remove-turn-1', 'queue-detail-remove'])(
  'preserves Remove via %s',
  async (testID) => {
    await render();
    if (testID === 'queue-detail-remove') open();
    const opened = testID === 'queue-detail-remove' ? previewSheet() : undefined;
    await press(testID);
    if (opened) {
      expect(previewSheet()).toBe(opened);
      settlePreviewClose();
    }
    expect(mockCancel).toHaveBeenCalledWith('session-1', 'turn-1');
    expect(mockInputs.map((queued) => queued.turnId)).toEqual(['turn-2']);
    refresh();
    expect(queueCount()).toBe('1');
    expect(composer.draft).toBe('');
    expect(composer.attachments).toEqual([]);
  },
);

it('restores text and ready attachment references only after confirmed withdrawal', async () => {
  await render();
  open();
  const opened = previewSheet();
  let finish!: (value: string) => void;
  mockCancel.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press('queue-take-back');
  expect(composer.draft).toBe('');
  expect(composer.attachments).toEqual([]);
  await act(async () => {
    mockInputs = mockInputs.slice(1);
    finish('withdrawn');
  });
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(composer.draft).toBe(restoredText);
  expect(composer.attachments).toEqual([
    expect.objectContaining({
      id: 'file-1',
      fileEntryId: mockFile.entry.id,
      status: 'ready',
      kind: 'image',
    }),
  ]);
  expect(mockInputs.map((queued) => queued.turnId)).toEqual(['turn-2']);
  expect(previewSheet()).toBe(opened);
  settlePreviewClose();
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockStop).not.toHaveBeenCalled();
});

it.each(['text', 'attachments', 'both'])(
  'keeps %s byte-identical when conflict is cancelled or dismissed',
  async (content) => {
    await render(
      content === 'attachments' ? '' : '  Existing\n draft ',
      content === 'text' ? [] : [existingAttachment],
    );
    open();
    const before = JSON.stringify({ composer, inputs: mockInputs });
    await press('queue-take-back');
    expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
    expect(lastConfirmAlert()).toEqual(
      expect.objectContaining({
        confirmLabel: 'Replace composer content',
        cancelLabel: 'Cancel take-back',
        role: 'destructive',
      }),
    );
    expect(JSON.stringify({ composer, inputs: mockInputs })).toBe(before);
    expect(mockCancel).not.toHaveBeenCalled();
  },
);

it('resolves replacement before withdrawing and replaces both text and attachments', async () => {
  await render('existing', [existingAttachment]);
  open();
  await press('queue-take-back');
  expect(mockCancel).not.toHaveBeenCalled();
  await act(async () => lastConfirmAlert().onConfirm());
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(composer.draft).toBe(restoredText);
  expect(composer.attachments.map((attachment) => attachment.id)).toEqual(['file-1']);
});

it.each([
  ['already-started', 'This message has already started.'],
  ['not-found', 'This message is no longer in the queue.'],
])(
  'preserves the composer for %s and explains the result without success',
  async (result, label) => {
    await render('existing', [existingAttachment]);
    open();
    const before = JSON.stringify(composer);
    mockCancel.mockResolvedValue(result);
    await press('queue-take-back');
    await act(async () => lastConfirmAlert().onConfirm());
    expect(JSON.stringify(composer)).toBe(before);
    expect(mockToast).toHaveBeenCalledWith({ label });
    expect(mockToast.mock.calls.some(([feedback]) => feedback.variant === 'success')).toBe(false);
    expect(mockStop).not.toHaveBeenCalled();
  },
);

it('preserves the composer and explains a rejected withdrawal', async () => {
  await render('existing', [existingAttachment]);
  open();
  const before = JSON.stringify(composer);
  mockCancel.mockRejectedValue(new Error('private diagnostic'));
  await press('queue-take-back');
  await act(async () => lastConfirmAlert().onConfirm());
  expect(JSON.stringify(composer)).toBe(before);
  expect(mockToast).toHaveBeenCalledWith({
    label: "Couldn't take back the queued message. Your draft is unchanged.",
    variant: 'danger',
  });
});

it('allows one in-flight cancellation for repeated take-back and Remove taps', async () => {
  await render();
  open();
  let finish!: (value: string) => void;
  mockCancel.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const takeBack = tree.root.findByProps({ testID: 'queue-take-back' }).props.onPress;
  const remove = tree.root.findByProps({ testID: 'chat-input-queue-remove-turn-1' }).props.onPress;
  act(() => {
    takeBack();
    takeBack();
    remove();
  });
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(tree.root.findByProps({ testID: 'queue-take-back' }).props.disabled).toBe(true);
  await act(async () => finish('withdrawn'));
  act(() => {
    takeBack();
    remove();
  });
  expect(mockCancel).toHaveBeenCalledTimes(1);
});

it('uses the same stop feedback with a drafted follow-up and leaves the draft intact', async () => {
  await render('Next question');
  const stop = tree.root.findByProps({ testID: 'chat-composer-stop', accessibilityRole: 'button' });
  expect(stop.props.disabled).toBe(false);
  await act(async () => stop.props.onPress());

  expect(mockCancelHaptics).toHaveBeenCalledTimes(1);
  expect(mockLight).toHaveBeenCalledTimes(1);
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(mockCancelHaptics.mock.invocationCallOrder[0]).toBeLessThan(
    mockLight.mock.invocationCallOrder[0],
  );
  expect(mockLight.mock.invocationCallOrder[0]).toBeLessThan(mockStop.mock.invocationCallOrder[0]);
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(composer.draft).toBe('Next question');
});

it('resends through the normal composer and appends behind waiting messages while streaming', async () => {
  await render();
  open();
  await press('queue-take-back');
  settlePreviewClose();
  expect(mockSubmit).not.toHaveBeenCalled();
  act(() => actions.editDraft('Edited in the normal composer'));
  const send = tree.root.findByProps({ testID: 'chat-composer-send', accessibilityRole: 'button' });
  expect(send.props.disabled).toBe(false);
  await act(async () => send.props.onPress());
  refresh();
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit.mock.calls[0][0]).toEqual([
    { type: 'text', text: 'Edited in the normal composer' },
    { type: 'file', fileEntryId: mockFile.entry.id, mediaType: 'image/png', filename: 'photo.png' },
  ]);
  expect(mockInputs.map((queued) => queued.turnId)).toEqual(['turn-2', 'resent']);
  expect(composer.draft).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(mockStop).not.toHaveBeenCalled();
  expect(tree.root.findAllByProps({ testID: 'chat-composer-dictation' })).toHaveLength(0);
  expect(
    tree.root.findAllByProps({ testID: 'chat-composer-send', accessibilityRole: 'button' }),
  ).toHaveLength(0);
  const stop = tree.root.findByProps({ testID: 'chat-composer-stop', accessibilityRole: 'button' });
  expect(stop.props.disabled).toBe(false);
  await act(async () => stop.props.onPress());
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(mockSubmit).toHaveBeenCalledTimes(1);

  mockIsExecuting = false;
  refresh();
  expect(tree.root.findAllByProps({ testID: 'chat-composer-stop' })).toHaveLength(0);
  const dictation = tree.root.findByProps({
    testID: 'chat-composer-dictation',
    accessibilityRole: 'button',
  });
  expect(dictation.props.disabled).toBe(false);
});

it('submits Return during streaming through the send path after waiting messages', async () => {
  await render('Follow up while streaming', [existingAttachment]);
  expect(tree.root.findByType('ChatEditor' as never).props.submitOnReturn).toBe(true);
  await act(async () =>
    tree.root.findByType('ChatEditor' as never).props.onReturnSubmit('Follow up while streaming'),
  );
  refresh();

  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit).toHaveBeenCalledWith([
    { type: 'text', text: 'Follow up while streaming' },
    {
      type: 'file',
      fileEntryId: existingAttachment.fileEntryId,
      mediaType: existingAttachment.mediaType,
      filename: existingAttachment.name,
    },
  ]);
  expect(mockInputs.map((queued) => queued.turnId)).toEqual(['turn-1', 'turn-2', 'resent']);
  expect(composer.draft).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(mockStop).not.toHaveBeenCalled();
});

it('ignores repeated Return while submission is pending and preserves a newer draft', async () => {
  await render('First follow-up');
  let finish!: () => void;
  mockSubmit.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const submit = tree.root.findByType('ChatEditor' as never).props.onReturnSubmit;
  let sending!: Promise<void>;
  act(() => {
    sending = submit('First follow-up');
    void submit('First follow-up');
  });
  act(() => actions.setDraft('Newer follow-up'));
  await act(async () => submit('Newer follow-up'));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(composer.draft).toBe('Newer follow-up');
  await act(async () => {
    finish();
    await sending;
  });
  expect(composer.draft).toBe('Newer follow-up');
  expect(mockStop).not.toHaveBeenCalled();
});

it.each(['', 'Older draft'])(
  'queues the native Return text once while the rendered draft is %j',
  async (renderedDraft) => {
    await render(renderedDraft);
    await act(async () =>
      tree.root.findByType('ChatEditor' as never).props.onReturnSubmit('Latest native draft'),
    );
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledWith([{ type: 'text', text: 'Latest native draft' }]);
    expect(mockInputs.map((queued) => queued.turnId)).toEqual(['turn-1', 'turn-2', 'resent']);
    expect(mockStop).not.toHaveBeenCalled();
  },
);

it('ignores a whitespace-only keyboard submission even with an older rendered draft', async () => {
  await render('Older draft');
  await act(async () => tree.root.findByType('ChatEditor' as never).props.onReturnSubmit(' \n '));
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockStop).not.toHaveBeenCalled();
});

it('keeps native Return as editing when the preference is off', async () => {
  mockEnterToSend = false;
  await render('Use keyboard newlines');
  expect(tree.root.findByType('ChatEditor' as never).props.submitOnReturn).toBe(false);
});

it('closes the detail sheet when the existing preview opens beside chat', async () => {
  await render();
  open();
  mockOpenFile.mockReturnValueOnce('pane');
  const before = JSON.stringify(mockInputs);
  act(() =>
    tree.root.findByProps({ testID: `queue-attachment-${mockFile.entry.id}` }).props.onPress(),
  );
  settlePreviewClose();
  expect(JSON.stringify(mockInputs)).toBe(before);
  expect(mockCancel).not.toHaveBeenCalled();
});

it('preserves newer composer content during withdrawal and can restore later without another cancel', async () => {
  await render();
  open();
  let finish!: (value: string) => void;
  mockCancel.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press('queue-take-back');
  act(() => actions.setDraft('Newer draft'));
  await act(async () => {
    mockInputs = mockInputs.slice(1);
    finish('withdrawn');
  });
  expect(composer.draft).toBe('Newer draft');
  expect(mockToast).toHaveBeenCalledWith({
    label: expect.stringContaining('your draft changed'),
    variant: 'danger',
  });
  await press('queue-take-back');
  expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
  await act(async () => lastConfirmAlert().onConfirm());
  expect(composer.draft).toBe(restoredText);
  expect(mockCancel).toHaveBeenCalledTimes(1);
});

it('numbers rows in sending order and joins attachments and the quote in one quiet line', async () => {
  const quoted = input();
  quoted.userMessage.parts = [
    {
      id: 'text-1',
      type: 'text',
      text: 'Make it work offline',
      state: 'done',
      quotes: [
        {
          id: 'q',
          sourceMessageId: '00000000-0000-7000-8000-000000000001',
          text: 'Store **records** in the browser',
        },
      ],
      quoteAuthor: { role: 'assistant', name: 'Cherry' },
    },
    ...quoted.userMessage.parts.filter((part) => part.type === 'file'),
  ];
  mockInputs = [quoted, input('turn-2')];
  await render();
  const row = tree.root.findByProps({ testID: 'queue-preview-turn-1' });
  const strings = (nodes: { props: { children?: unknown } }[]) => [
    ...new Set(nodes.map((node) => String(node.props.children))),
  ];
  expect(strings(row.findAll((node) => typeof node.props.children === 'string'))).toEqual([
    'Make it work offline',
    'photo.png · Cherry: Store records in the browser',
  ]);
  expect(
    strings(tree.root.findAll((node) => node.props.className?.includes?.('tabular-nums'))),
  ).toEqual(['1', '2']);
});

it('taking back a queued message puts its quote back in the composer, or clears it', async () => {
  const quote = {
    id: 'q',
    sourceMessageId: '00000000-0000-7000-8000-000000000001',
    text: 'Passage',
  };
  const quoted = input();
  quoted.userMessage.parts = [
    {
      id: 'text-1',
      type: 'text',
      text: 'Offline please',
      state: 'done',
      quotes: [quote],
      quoteAuthor: { role: 'assistant', name: 'Cherry' },
    },
  ];
  mockInputs = [quoted, input('turn-2')];
  await render();
  open();
  expect(text()).toContain('Cherry: Passage');
  await press('queue-take-back');
  expect(composer.draft).toBe('[“Passage”](quote://q)\nOffline please');
  expect(mockRestoreQuote).toHaveBeenCalledWith(
    expect.objectContaining({
      quotes: [quote],
      quoteAuthor: { role: 'assistant', name: 'Cherry' },
    }),
  );
  act(() => actions.setDraft(''));
  act(() => tree.root.findByProps({ testID: 'queue-preview-turn-2' }).props.onPress());
  await press('queue-take-back');
  expect(mockRestoreQuote).toHaveBeenLastCalledWith({});
});

it('asks before replacing a quote the composer already holds', async () => {
  mockQuoteFields = {
    quotes: [{ id: 'q', sourceMessageId: '00000000-0000-7000-8000-000000000001', text: 'Held' }],
    quoteAuthor: { role: 'assistant' },
  };
  await render();
  act(() => actions.setDraft('[“Held”](quote://q)'));
  open();
  await press('queue-take-back');
  expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
  expect(mockCancel).not.toHaveBeenCalled();
  expect(mockRestoreQuote).not.toHaveBeenCalled();
});

it('does not re-render queued chrome while typing in the composer draft', async () => {
  await render();
  const initialRenders = mockQueueSurfaceRenders;
  expect(initialRenders).toBeGreaterThan(0);
  for (const next of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
    act(() => actions.editDraft(next));
  }
  expect(mockQueueSurfaceRenders).toBe(initialRenders);
});

it('offers manual Send instead of Steer when paused after stop, and keeps take-back and remove working', async () => {
  mockIsExecuting = false;
  mockSteer.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue('accepted');
  await render();
  const action = tree.root.findByProps({ testID: 'chat-input-queue-steer-turn-1' });
  expect(action.props.children).toBe('Send');
  expect(action.props.accessibilityLabel).toBe('Send');

  await press('chat-input-queue-steer-turn-1');
  expect(mockToast).toHaveBeenCalledWith({
    label: 'Message was not sent. Try again.',
    variant: 'danger',
  });
  expect(queueCount()).toBe('2');

  await press('chat-input-queue-steer-turn-1');
  expect(mockSteer).toHaveBeenCalledTimes(2);
  expect(mockSteer).toHaveBeenLastCalledWith('session-1', 'turn-1');

  await press('chat-input-queue-remove-turn-2');
  expect(mockCancel).toHaveBeenCalledWith('session-1', 'turn-2');
});

it('sends a previously accepted steer when stopping puts its row back in the queue', async () => {
  mockSteer.mockResolvedValue('accepted');
  await render();
  await press('chat-input-queue-steer-turn-1');
  expect(mockSteer).toHaveBeenCalledTimes(1);

  mockIsExecuting = false;
  refresh();
  expect(tree.root.findByProps({ testID: 'chat-input-queue-steer-turn-1' }).props.children).toBe(
    'Send',
  );
  await press('chat-input-queue-steer-turn-1');
  expect(mockSteer).toHaveBeenCalledTimes(2);
});
