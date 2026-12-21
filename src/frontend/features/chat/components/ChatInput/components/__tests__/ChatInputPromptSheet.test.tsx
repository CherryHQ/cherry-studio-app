import { BottomSheet } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { UserQuestionSheet } from '../../../UserQuestionSheet';
import { ChatInputPromptSheet } from '../ChatInputPromptSheet';

const mockReadPrompt = jest.fn();
const mockAddMcpContentToDraft = jest.fn();
const mockToastShow = jest.fn();
const mockOnClose = jest.fn();
const mockOnSelect = jest.fn();
const mockConversation = {
  addAttachments: jest.fn(),
  consumed: jest.fn(),
  message: jest.fn(),
  snapshot: () => [],
  updateContext: jest.fn(),
};
const mockFiles = {};

jest.mock('@cherrystudio/app-icons/icons/message-square-text', () => () => null);
jest.mock('@cherrystudio/ui/components', () => ({
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
  useOverlayPickerSheet: jest.requireActual('@cherrystudio/ui/components').useOverlayPickerSheet,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BottomSheet: ({ children, open }: { children?: ReactNode; open: boolean }) =>
    open ? children : null,
  Spinner: () => null,
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerPickerSession: jest.fn(),
}));
jest.mock('@/frontend/components/McpApp', () => ({
  useMcpAppConversation: () => mockConversation,
}));
jest.mock('@/frontend/components/McpContent', () => ({
  addMcpContentToDraft: (...args: unknown[]) => mockAddMcpContentToDraft(...args),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: (name: string) => (name === 'mcp' ? { readPrompt: mockReadPrompt } : mockFiles),
}));
jest.mock('../../../UserQuestionSheet', () => ({ UserQuestionSheet: () => null }));

const prompts = [
  {
    serverId: 'srv-1',
    serverName: 'Server',
    prompt: { kind: 'prompt' as const, key: 'brief', title: 'Brief', arguments: [] },
  },
];

let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.clearAllMocks();
  mockAddMcpContentToDraft.mockResolvedValue(undefined);
});

afterEach(() => act(() => renderer.unmount()));

test('rejects prompts with binary files without adding attachments when allowAttachments is false', async () => {
  mockReadPrompt.mockResolvedValueOnce({
    serverName: 'Server',
    title: 'Brief',
    text: 'Summary',
    files: [{ name: 'doc.pdf', mimeType: 'application/pdf', data: 'AQID' }],
  });
  await act(async () => {
    renderer = create(
      <ChatInputPromptSheet
        agentId="agent-1"
        allowAttachments={false}
        onClose={mockOnClose}
        onSelect={mockOnSelect}
        open
        prompts={prompts}
      />,
    );
  });

  await act(async () => {
    renderer.root.findByProps({ testID: 'chat-prompt-srv-1-brief' }).props.onPress();
    await Promise.resolve();
  });

  expect(mockAddMcpContentToDraft).not.toHaveBeenCalled();
  expect(mockOnSelect).not.toHaveBeenCalled();
  expect(mockToastShow).toHaveBeenCalledWith({ label: 'mcp.content.failed', variant: 'danger' });
});

test('inserts text-only prompts normally when allowAttachments is false', async () => {
  const preview = { serverName: 'Server', title: 'Brief', text: 'Summary', files: [] };
  mockReadPrompt.mockResolvedValueOnce(preview);
  await act(async () => {
    renderer = create(
      <ChatInputPromptSheet
        agentId="agent-1"
        allowAttachments={false}
        onClose={mockOnClose}
        onSelect={mockOnSelect}
        open
        prompts={prompts}
      />,
    );
  });

  await act(async () => {
    renderer.root.findByProps({ testID: 'chat-prompt-srv-1-brief' }).props.onPress();
    await Promise.resolve();
  });

  expect(mockAddMcpContentToDraft).toHaveBeenCalledWith(
    preview,
    mockFiles,
    mockConversation,
    expect.any(AbortSignal),
  );
  expect(mockOnSelect).toHaveBeenCalledTimes(1);
  expect(mockToastShow).not.toHaveBeenCalled();
});

test.each(['list', 'arguments'])('waits for both sheets when %s closes first', (first) => {
  const onClosed = jest.fn();
  const choice = prompts[0];
  const prompt = { ...choice.prompt, arguments: [{ name: 'topic', required: true }] };
  act(() => {
    renderer = create(
      <ChatInputPromptSheet
        agentId="agent-1"
        onClose={mockOnClose}
        onClosed={onClosed}
        onSelect={mockOnSelect}
        open
        prompts={[{ ...choice, prompt }]}
      />,
    );
  });

  act(() => renderer.root.findByProps({ testID: 'chat-prompt-srv-1-brief' }).props.onPress());
  const list = renderer.root.findByType(BottomSheet);
  const argumentSheet = renderer.root.findByType(UserQuestionSheet);
  expect(list.props.active).toBe(false);
  expect(argumentSheet.props.open).toBe(true);
  act(() => list.props.onClose());
  expect(mockOnClose).toHaveBeenCalledTimes(1);
  expect(argumentSheet.props.open).toBe(false);
  const order = first === 'list' ? [list, argumentSheet] : [argumentSheet, list];
  act(() => order[0].props.onClosed());
  expect(onClosed).not.toHaveBeenCalled();
  act(() => order[1].props.onClosed());
  expect(onClosed).toHaveBeenCalledTimes(1);
  expect(mockReadPrompt).not.toHaveBeenCalled();
});
