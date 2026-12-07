import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ChatRouteParamsInput } from '@/frontend/appShell/navigation/chat';

import { ChatInputMenu } from '../ChatInputMenu';

let mockParams: ChatRouteParamsInput;
let mockIsFocused = true;
const mockDeletedUris: string[] = [];
const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockFocus = jest.fn();
const mockCamera = jest.fn();
const mockAddAttachments = jest.fn();
const shot = {
  id: 'photo:file:///raw-camera.jpg',
  kind: 'image',
  mediaType: 'image/jpeg',
  name: 'Image',
  uri: 'file:///raw-camera.jpg',
};
const mockPhotos = jest.fn();
const mockUpload = jest.fn();
const mockReplaceInput = jest.fn(async (present: () => void) => present());

jest.mock('expo-file-system', () => ({
  File: jest.fn((uri: string) => ({
    exists: true,
    delete: () => mockDeletedUris.push(uri),
  })),
}));
jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: mockPush, setParams: mockSetParams }),
}));
jest.mock('@/frontend/appShell/navigation/chat', () =>
  jest.requireActual('@/frontend/appShell/navigation/chat/chatRoute'),
);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => ({
  BottomSheet: ({ children, open, ...props }: { children: ReactNode; open: boolean }) =>
    jest.requireActual('react').createElement('Sheet', { ...props, open }, open ? children : null),
  Composer: {
    Action: (props: object) => jest.requireActual('react').createElement('Action', props),
  },
  Image: () => null,
  ImageEditor: (props: object) => jest.requireActual('react').createElement('CropEditor', props),
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('@/frontend/components/Composer', () => ({
  useCameraCropCapture: jest.requireActual(
    '@/frontend/components/Composer/hooks/useCameraCropCapture',
  ).useCameraCropCapture,
  useComposerMeta: () => ({ inputRef: { current: { focus: mockFocus } } }),
  useComposerPresentationActions: () => ({ runInputReplacement: mockReplaceInput }),
  useComposerActions: () => ({ addAttachments: mockAddAttachments }),
  useComposerMediaActions: () => ({
    captureCameraPhoto: mockCamera,
    openPhotoLibrary: mockPhotos,
  }),
  useComposerDocumentPicker: () => mockUpload,
}));
const mockUseFileWorkspace = jest.fn((..._args: unknown[]) => ({}));
const mockUsePluginCatalog = jest.fn(() => ({ data: [] }));
const mockUsePluginConnections = jest.fn(() => ({ data: [] }));
const mockUseChatInputMcpPrompts = jest.fn((..._args: unknown[]) => []);

jest.mock('@/frontend/hooks/file', () => ({
  useFileWorkspace: (...args: unknown[]) => mockUseFileWorkspace(...args),
}));
jest.mock('@/frontend/hooks/mcp/useMcpIcon', () => ({ useMcpIcon: () => undefined }));
jest.mock('@/frontend/hooks/plugin', () => ({
  usePluginCatalog: () => mockUsePluginCatalog(),
  usePluginConnections: () => mockUsePluginConnections(),
}));
jest.mock('../../hooks/useChatInputMcpPrompts', () => ({
  useChatInputMcpPrompts: (...args: unknown[]) => mockUseChatInputMcpPrompts(...args),
}));
jest.mock('../ChatInputPluginSheet', () => ({ ChatInputPluginSheet: () => null }));
jest.mock('../ChatInputPromptSheet', () => ({
  ChatInputPromptSheet: (props: object) =>
    jest.requireActual('react').createElement('PromptSheet', props),
}));
jest.mock('../ChatInputSkillSheet', () => ({
  ChatInputSkillSheet: (props: object) =>
    jest.requireActual('react').createElement('SkillSheet', props),
}));
jest.mock('../ChatInputSsh', () => ({
  ChatInputSshSheet: (props: object) =>
    jest.requireActual('react').createElement('SshSheet', props),
}));
jest.mock('../FilePickerBottomSheet', () => ({
  FilePickerBottomSheet: (props: object) =>
    jest.requireActual('react').createElement('FilePickerSheet', props),
}));
jest.mock('../../../FileWorkspaceSheet', () => ({
  FileWorkspaceSheet: (props: object) =>
    jest.requireActual('react').createElement('WorkspaceSheet', props),
}));

let renderer: ReactTestRenderer;
const menu = () => renderer.root.findByType('Sheet' as never).props;
const trigger = () => renderer.root.findByType('Action' as never).props;

beforeEach(() => {
  jest.clearAllMocks();
  mockDeletedUris.length = 0;
  mockIsFocused = true;
  mockParams = { agentId: 'agent-b' };
  mockReplaceInput.mockImplementation(async (present) => present());
  mockCamera.mockReset();
  mockCamera.mockResolvedValue(null);
});
afterEach(() => act(() => renderer.unmount()));

async function mount(media: 'all' | 'images' = 'all') {
  await act(async () => {
    renderer = create(
      <ChatInputMenu
        agentId="agent-b"
        enabled
        media={media}
        promptAgentId={media === 'all' ? 'agent-b' : undefined}
        showPlugins={media === 'all'}
        skillAgentId="agent-b"
      />,
    );
  });
}

test.each([{ agentId: 'agent-b' }, { sessionId: 'session-b' }])(
  'retains the chat target %j when adding a Skill after both sheets close',
  async (params) => {
    mockParams = params;
    await mount();
    await act(async () => trigger().onPress());
    act(() => renderer.root.findByProps({ testID: 'chat-composer-skills' }).props.onPress());
    act(() => renderer.root.findByType('SkillSheet' as never).props.onAdd());
    expect(mockPush).not.toHaveBeenCalled();
    act(() => menu().onClosed());
    expect(mockPush).not.toHaveBeenCalled();
    act(() => renderer.root.findByType('SkillSheet' as never).props.onClosed());
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/skills', params });
  },
);

test('keeps workspace selection available in the image-only tools menu', async () => {
  mockParams = { sessionId: 'image-session' };
  await mount('images');
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ testID: 'chat-file-workspace' }).props.onPress());
  const workspace = renderer.root.findByType('WorkspaceSheet' as never).props;
  expect(workspace.open).toBe(true);
  expect(workspace.address).toEqual({ sessionId: 'image-session' });
  act(() => workspace.onClose());
  expect(menu().open).toBe(true);
  expect(renderer.root.findAllByType('WorkspaceSheet' as never)).toHaveLength(0);
});

test('closes an active tool panel when disabled and keeps it closed when enabled again', async () => {
  await mount();
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ testID: 'chat-composer-skills' }).props.onPress());
  expect(renderer.root.findByType('SkillSheet' as never).props.open).toBe(true);
  for (const enabled of [false, true]) {
    act(() =>
      renderer.update(
        <ChatInputMenu agentId="agent-b" enabled={enabled} media="all" skillAgentId="agent-b" />,
      ),
    );
    expect(menu().open).toBe(false);
    expect(renderer.root.findAllByType('SkillSheet' as never)).toHaveLength(0);
  }
});

test('accepts only one nested selection until both sheets have closed', async () => {
  await mount();
  await act(async () => trigger().onPress());
  const openSkills = () =>
    renderer.root.findByProps({ testID: 'chat-composer-skills' }).props.onPress();
  const skill = () => renderer.root.findByType('SkillSheet' as never).props;
  act(() => openSkills());
  const { onSelect, onClosed } = skill();

  act(() => {
    expect(onSelect()).toBe(true);
    expect(onSelect()).toBe(false);
  });
  act(() => menu().onClosed());
  expect(mockFocus).not.toHaveBeenCalled();
  act(() => onClosed());
  expect(mockFocus).toHaveBeenCalledTimes(1);

  await act(async () => trigger().onPress());
  act(() => openSkills());
  act(() => expect(skill().onSelect()).toBe(true));
});

test('opens SSH as a child sheet and finishes selection after both sheets close', async () => {
  const prepareSsh = jest.fn();
  await act(async () => {
    renderer = create(
      <ChatInputMenu enabled media="all" onPickSsh={prepareSsh} sshContextId="draft:ssh-draft" />,
    );
  });
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ testID: 'chat-composer-ssh' }).props.onPress());
  expect(prepareSsh).toHaveBeenCalledTimes(1);
  const ssh = () => renderer.root.findByType('SshSheet' as never).props;
  expect(ssh().contextId).toBe('draft:ssh-draft');
  expect(ssh().open).toBe(true);
  expect(menu().active).toBe(false);
  act(() => ssh().onSelect());
  expect(menu().open).toBe(false);
  expect(ssh().open).toBe(false);
  act(() => menu().onClosed());
  expect(mockFocus).not.toHaveBeenCalled();
  act(() => ssh().onClosed());
  expect(mockFocus).toHaveBeenCalledTimes(1);
});

test('does not reverse a pending close or replay its media action on a later close', async () => {
  await mount();
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.onPress());
  expect(menu().open).toBe(false);
  expect(mockCamera).not.toHaveBeenCalled();
  await act(async () => trigger().onPress());
  expect(mockReplaceInput).toHaveBeenCalledTimes(1);
  expect(menu().open).toBe(false);
  await act(async () => menu().onClosed());
  expect(mockCamera).toHaveBeenCalledTimes(1);
  await act(async () => trigger().onPress());
  expect(menu().open).toBe(true);
  act(() => menu().onClose());
  act(() => menu().onClosed());
  expect(mockCamera).toHaveBeenCalledTimes(1);
});

test('discards an opening queued before a completed close', async () => {
  const openings: (() => void)[] = [];
  mockReplaceInput.mockImplementation(async (present) => {
    openings.push(present);
  });
  await mount();
  await act(async () => {
    trigger().onPress();
    trigger().onPress();
  });
  act(() => openings[0]());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.onPress());
  await act(async () => menu().onClosed());
  expect(mockCamera).toHaveBeenCalledTimes(1);
  act(() => openings[1]());
  expect(menu().open).toBe(false);
});

test('defers workspace, MCP prompt, and plugin queries until the tools menu and plugin panel open', async () => {
  await mount();
  expect(mockUseFileWorkspace).not.toHaveBeenCalled();
  expect(mockUseChatInputMcpPrompts).not.toHaveBeenCalled();
  expect(mockUsePluginCatalog).not.toHaveBeenCalled();
  expect(mockUsePluginConnections).not.toHaveBeenCalled();

  await act(async () => trigger().onPress());
  expect(mockUseFileWorkspace).toHaveBeenCalledTimes(1);
  expect(mockUseChatInputMcpPrompts).toHaveBeenCalledWith('agent-b');
  expect(mockUsePluginCatalog).not.toHaveBeenCalled();
  expect(mockUsePluginConnections).not.toHaveBeenCalled();

  act(() => renderer.root.findByProps({ testID: 'chat-composer-plugins' }).props.onPress());
  expect(mockUsePluginCatalog).toHaveBeenCalledTimes(1);
  expect(mockUsePluginConnections).toHaveBeenCalledTimes(1);
});

test('disables media tiles, closes file picker, and blocks prompt files', async () => {
  mockUseChatInputMcpPrompts.mockReturnValue([
    {
      serverId: 'srv-1',
      serverName: 'Server',
      prompt: { key: 'p1', title: 'Prompt', arguments: [] },
    },
  ] as never);
  await act(async () => {
    renderer = create(
      <ChatInputMenu
        agentId="agent-b"
        enabled
        media="all"
        mediaDisabled={false}
        promptAgentId="agent-b"
        skillAgentId="agent-b"
      />,
    );
  });
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.file' }).props.onPress());
  expect(renderer.root.findAllByType('FilePickerSheet' as never)).toHaveLength(1);

  act(() =>
    renderer.update(
      <ChatInputMenu
        agentId="agent-b"
        enabled
        media="all"
        mediaDisabled
        promptAgentId="agent-b"
        skillAgentId="agent-b"
      />,
    ),
  );
  expect(renderer.root.findAllByType('FilePickerSheet' as never)).toHaveLength(0);
  expect(
    renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.disabled,
  ).toBe(true);
  expect(
    renderer.root.findByProps({ accessibilityLabel: 'chat.media.photos' }).props.disabled,
  ).toBe(true);
  expect(renderer.root.findByProps({ accessibilityLabel: 'chat.media.file' }).props.disabled).toBe(
    true,
  );

  act(() => renderer.root.findByProps({ testID: 'chat-composer-prompts' }).props.onPress());
  expect(renderer.root.findByType('PromptSheet' as never).props.allowAttachments).toBe(false);
});

const cropSheet = () =>
  renderer.root
    .findAllByType('Sheet' as never)
    .find((sheet) => sheet.props.testID === 'chat-camera-crop-sheet');
const cropEditor = () => renderer.root.findByType('CropEditor' as never).props;

async function captureForCrop() {
  mockCamera.mockResolvedValueOnce(shot);
  await mount();
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.onPress());
  expect(mockCamera).not.toHaveBeenCalled();
  await act(async () => menu().onClosed());
  expect(mockCamera).toHaveBeenCalledTimes(1);
}

test('opens a crop editor for the raw capture and adds only the confirmed crop', async () => {
  await captureForCrop();
  expect(mockAddAttachments.mock.calls).toEqual([]);
  expect(cropSheet()?.props.open).toBe(true);
  expect(cropEditor()).toMatchObject({ uri: shot.uri, mode: 'crop' });

  const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
  act(() => cropEditor().onSubmit({ rotation: 0, crop }));
  expect(mockAddAttachments).toHaveBeenCalledTimes(1);
  expect(mockAddAttachments).toHaveBeenCalledWith([{ ...shot, crop }]);
  expect(cropSheet()?.props.open).toBe(false);
  await act(async () => cropSheet()?.props.onClosed());
  expect(cropSheet()).toBeUndefined();
  expect(mockCamera).toHaveBeenCalledTimes(1);
  expect(mockDeletedUris).toEqual([]);
});

test.each(['Cancel', 'Android Back'])(
  '%s relaunches the camera once and deletes the unsubmitted temp photo',
  async (action) => {
    await captureForCrop();
    const { onBack, onClosed } = cropSheet()!.props;
    const cancel = action === 'Cancel' ? cropEditor().onCancel : onBack;
    act(() => cancel());
    expect(mockCamera).toHaveBeenCalledTimes(1);
    expect(cropSheet()?.props.open).toBe(false);

    await act(async () => {
      onClosed();
      onClosed();
    });
    expect(mockDeletedUris).toEqual([shot.uri]);
    expect(mockCamera).toHaveBeenCalledTimes(2);
    expect(cropSheet()).toBeUndefined();
    expect(menu().open).toBe(false);
    expect(mockAddAttachments).not.toHaveBeenCalled();
  },
);

test('deletes the temporary capture and stops relaunching when crop fails', async () => {
  await captureForCrop();
  act(() => cropEditor().onError());
  expect(cropSheet()?.props.open).toBe(false);
  await act(async () => cropSheet()?.props.onClosed());
  expect(mockDeletedUris).toEqual([shot.uri]);
  expect(mockCamera).toHaveBeenCalledTimes(1);
});

test('closes and deletes the temporary capture when composer becomes disabled', async () => {
  await captureForCrop();
  act(() =>
    renderer.update(
      <ChatInputMenu agentId="agent-b" enabled={false} media="all" skillAgentId="agent-b" />,
    ),
  );
  expect(cropSheet()).toBeUndefined();
  expect(mockDeletedUris).toEqual([shot.uri]);

  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  expect(cropSheet()).toBeUndefined();
});

test('discards a stale async camera capture after dismissToken invalidation', async () => {
  let resolvePending!: (value: typeof shot | null) => void;
  mockCamera.mockImplementationOnce(
    () =>
      new Promise<typeof shot | null>((resolve) => {
        resolvePending = resolve;
      }),
  );
  await mount();
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.onPress());
  await act(async () => menu().onClosed());

  mockParams = { agentId: 'agent-b', selectionHandoff: 'handoff-1' };
  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  await act(async () => resolvePending(shot));
  expect(cropSheet()).toBeUndefined();
  expect(mockDeletedUris).toEqual([shot.uri]);
});

test('cancels and cleans up crop immediately on blur without reopening on refocus', async () => {
  await captureForCrop();
  expect(cropSheet()?.props.open).toBe(true);
  const editor = cropEditor();

  mockIsFocused = false;
  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  expect(cropSheet()).toBeUndefined();
  expect(mockDeletedUris).toEqual([shot.uri]);
  act(() => editor.onSubmit({ rotation: 0, crop: { x: 0, y: 0, width: 1, height: 1 } }));
  expect(mockAddAttachments).not.toHaveBeenCalled();

  mockIsFocused = true;
  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  expect(cropSheet()).toBeUndefined();
});

test('discards a stale async camera capture when screen blurs and refocuses before resolve', async () => {
  let resolvePending!: (value: typeof shot | null) => void;
  let capturedShouldContinue: (() => boolean) | undefined;
  mockCamera.mockImplementationOnce(
    (shouldContinue?: () => boolean) =>
      new Promise<typeof shot | null>((resolve) => {
        capturedShouldContinue = shouldContinue;
        resolvePending = resolve;
      }),
  );
  await mount();
  await act(async () => trigger().onPress());
  act(() => renderer.root.findByProps({ accessibilityLabel: 'chat.media.camera' }).props.onPress());
  await act(async () => menu().onClosed());
  expect(capturedShouldContinue?.()).toBe(true);

  mockIsFocused = false;
  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  expect(capturedShouldContinue?.()).toBe(false);
  mockIsFocused = true;
  act(() =>
    renderer.update(<ChatInputMenu agentId="agent-b" enabled media="all" skillAgentId="agent-b" />),
  );
  expect(capturedShouldContinue?.()).toBe(false);

  await act(async () => resolvePending(shot));
  expect(cropSheet()).toBeUndefined();
  expect(mockDeletedUris).toEqual([shot.uri]);
});

test('deletes an unsubmitted camera capture on unmount', async () => {
  await captureForCrop();
  expect(cropSheet()?.props.open).toBe(true);
  await act(async () => renderer.unmount());
  expect(mockDeletedUris).toEqual([shot.uri]);
});
