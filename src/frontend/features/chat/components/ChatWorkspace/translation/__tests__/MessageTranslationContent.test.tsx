import { MorphSlot } from '@cherrystudio/ui/motion';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';

import { MessageTranslationContent } from '../MessageTranslationContent';
import type { MessageTranslationState } from '../MessageTranslationStore';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const mockSetStringAsync = jest.fn().mockResolvedValue(true);
const mockShowToast = jest.fn();
const mockSuccessHaptic = jest.fn();
let mockTranslationState:
  | {
      source: { messageId: string; sourceHash: string; text: string };
      state: Mutable<
        Pick<MessageTranslationState, 'visible' | 'status' | 'language' | 'content' | 'error'>
      >;
      store: { start: jest.Mock; cancel: jest.Mock; toggle: jest.Mock };
    }
  | undefined;
let mockCloseImmediately = false;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('expo-clipboard', () => ({
  setStringAsync: (text: string) => mockSetStringAsync(text),
}));
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { success: () => mockSuccessHaptic() },
}));
jest.mock('@cherrystudio/ui/motion', () => ({ MorphSlot: () => null }));
jest.mock('@/frontend/hooks/useTranslationLanguageMenu', () => ({
  useTranslationLanguageMenu: () => [],
}));
jest.mock('../MessageTranslationProvider', () => ({
  useMessageTranslation: () => mockTranslationState,
}));
jest.mock('@/frontend/components/MarkdownText', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    MarkdownText: ({ markdown }: { markdown: string }) => (
      <Text testID="translation-markdown">{markdown}</Text>
    ),
  };
});
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement, useLayoutEffect } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    MessageActions: jest.requireActual('@cherrystudio/ui/components').MessageActions,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    ActionMenu: ({ children }: { children: ReactNode }) => children,
    BackgroundPressExclusion: ({ children }: { children: ReactNode }) => children,
    ContextMenuExclusion: ({ children }: { children: ReactNode }) => children,
    Button: ({ icon, ...props }: { icon?: ReactNode }) => <View {...props}>{icon}</View>,
    DisclosureContent: (props: {
      animateOnMount?: boolean;
      children: ReactNode;
      onClosed?: () => void;
    }) => {
      const { children, onClosed } = props;
      useLayoutEffect(() => {
        if (mockCloseImmediately && children === null) onClosed?.();
      }, [children, onClosed]);
      return createElement('DisclosureContent', props);
    },
    MessagePart: {
      Translation: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    },
    useToast: () => ({ toast: { show: mockShowToast } }),
  };
});

describe('translation disclosure', () => {
  const message: MessageListItem = { id: 'm1', role: 'assistant', status: 'success', data: {} };
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockTranslationState = {
      source: { messageId: 'm1', sourceHash: 'hash', text: 'Original' },
      state: { visible: true, status: 'success', language: 'zh-CN', content: 'Translation' },
      store: { start: jest.fn(), cancel: jest.fn(), toggle: jest.fn() },
    };
  });

  afterEach(() => {
    act(() => renderer.unmount());
    mockCloseImmediately = false;
  });

  function render() {
    act(() => {
      renderer = create(<MessageTranslationContent message={message} />);
    });
  }

  function update(nextMessage = message) {
    act(() => renderer.update(<MessageTranslationContent message={nextMessage} />));
  }

  function disclosure() {
    return renderer.root.findByType('DisclosureContent' as never);
  }

  it.each(['collapsed', 'untranslated'])('renders no child when initially %s', (mode) => {
    const translation = mockTranslationState!;
    translation.state.visible = false;
    if (mode === 'untranslated') mockTranslationState = undefined;
    render();
    expect(renderer.toJSON()).toBeNull();

    translation.state.visible = true;
    mockTranslationState = translation;
    update();
    expect(disclosure().props.animateOnMount).toBe(true);
    expect(disclosure().findByProps({ testID: 'message-translation' })).toBeTruthy();
  });

  it('skips initial mount animation when already visible, then animates on reopen after collapse', () => {
    render();
    expect(disclosure().props.animateOnMount).toBe(false);

    mockTranslationState!.state.visible = false;
    update();
    act(() => disclosure().props.onClosed?.());
    expect(renderer.toJSON()).toBeNull();

    mockTranslationState!.state.visible = true;
    update();
    expect(disclosure().props.animateOnMount).toBe(true);
  });

  it.each(['hidden', 'cleared'])('keeps a %s translation mounted until onClosed', (mode) => {
    render();
    const initial = disclosure();
    const translation = mockTranslationState!;
    if (mode === 'hidden') {
      act(() => initial.findByProps({ testID: 'message-translation-collapse' }).props.onPress());
      expect(translation.store.toggle).toHaveBeenCalledWith(translation.source);
      translation.state.visible = false;
    } else {
      mockTranslationState = undefined;
    }
    update();

    expect(disclosure()).toBe(initial);
    expect(disclosure().props.children).toBeNull();
    expect(disclosure().props.onClosed).toEqual(expect.any(Function));
    act(() => disclosure().props.onClosed?.());
    expect(renderer.toJSON()).toBeNull();
  });

  it('keeps the same disclosure when reopened during collapse', () => {
    render();
    const initial = disclosure();
    mockTranslationState!.state.visible = false;
    update();
    const onClosed = disclosure().props.onClosed;

    mockTranslationState!.state.visible = true;
    update();
    act(() => onClosed?.());
    expect(disclosure()).toBe(initial);
    expect(disclosure().findByProps({ testID: 'message-translation' })).toBeTruthy();
  });

  it('drops the closing disclosure when the row switches messages', () => {
    render();
    const initial = disclosure();
    const translation = mockTranslationState!;
    translation.state.visible = false;
    update();
    const onClosed = disclosure().props.onClosed;

    const nextMessage = { ...message, id: 'm2' };
    translation.source.messageId = nextMessage.id;
    update(nextMessage);
    expect(renderer.toJSON()).toBeNull();

    translation.state.visible = true;
    update(nextMessage);
    const next = disclosure();
    expect(next).not.toBe(initial);
    expect(next.props.animateOnMount).toBe(true);
    act(() => onClosed?.());
    expect(disclosure()).toBe(next);
  });

  it('mounts a fresh disclosure without animating when switching directly to an already-visible message', () => {
    render();
    const initial = disclosure();
    mockTranslationState!.state.visible = false;
    update();

    const nextMessage = { ...message, id: 'm2' };
    mockTranslationState!.source.messageId = nextMessage.id;
    mockTranslationState!.state.visible = true;
    update(nextMessage);

    const next = disclosure();
    expect(next).not.toBe(initial);
    expect(next.props.animateOnMount).toBe(false);
  });

  it('unmounts when reduced motion calls onClosed immediately', () => {
    mockCloseImmediately = true;
    render();
    mockTranslationState!.state.visible = false;
    update();
    expect(renderer.toJSON()).toBeNull();
  });

  it('shows temporary in-place confirmation only after the clipboard write succeeds', async () => {
    jest.useFakeTimers();
    try {
      const clipboard = Promise.withResolvers<boolean>();
      mockSetStringAsync.mockReturnValueOnce(clipboard.promise);
      render();
      const copy = () => renderer.root.findByProps({ testID: 'message-translation-copy' });
      const glyph = () => copy().findByType(MorphSlot).props.slotKey;

      act(() => copy().props.onPress());
      expect(glyph()).toBe('copy');
      expect(mockSuccessHaptic).not.toHaveBeenCalled();

      await act(async () => clipboard.resolve(true));
      expect(glyph()).toBe('copied');
      expect(copy().props.accessibilityLabel).toBe('chat.messageActions.copied');
      expect(mockSuccessHaptic).toHaveBeenCalledTimes(1);
      expect(mockShowToast).not.toHaveBeenCalled();

      act(() => jest.advanceTimersByTime(1200));
      expect(glyph()).toBe('copy');
      expect(copy().props.accessibilityLabel).toBe('chat.translation.copy');
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(['rejection', 'false result'])(
    'keeps failure feedback when the clipboard returns a %s',
    async (failure) => {
      if (failure === 'rejection')
        mockSetStringAsync.mockRejectedValueOnce(new Error('clipboard failed'));
      else mockSetStringAsync.mockResolvedValueOnce(false);
      render();
      const copy = () => renderer.root.findByProps({ testID: 'message-translation-copy' });

      await act(async () => copy().props.onPress());

      expect(copy().findByType(MorphSlot).props.slotKey).toBe('copy');
      expect(mockSuccessHaptic).not.toHaveBeenCalled();
      expect(mockShowToast).toHaveBeenCalledWith({
        label: 'chat.messageActions.copyFailed',
        variant: 'danger',
      });
    },
  );
});

it('retains duplicate-URL citation alias IDs in translated display and clipboard text', async () => {
  mockTranslationState = {
    source: { messageId: 'm1', sourceHash: 'hash', text: 'Original' },
    state: {
      visible: true,
      status: 'success',
      language: 'zh-CN',
      content: '第二个别名 [cite:lookup-2]，第一个 [cite:lookup-1]。',
    },
    store: { start: jest.fn(), cancel: jest.fn(), toggle: jest.fn() },
  };
  const message: MessageListItem = {
    id: 'm1',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        {
          type: 'dynamic-tool',
          toolCallId: 'call-1',
          toolName: 'web_search',
          input: {},
          state: 'output-available',
          output: undefined,
        },
        { type: 'text', text: 'Original [cite:lookup-1] and [cite:lookup-2].' },
      ],
      citationSources: [
        { id: 'lookup-1', title: 'First', url: 'https://same.example/doc' },
        { id: 'lookup-2', title: 'Alias', url: 'https://same.example/doc' },
      ],
    },
  };

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<MessageTranslationContent message={message} />);
  });

  const markdown = renderer.root.findByProps({ testID: 'translation-markdown' }).props.children;
  expect(markdown).toBe(
    '第二个别名 [❶](cite:https%3A%2F%2Fsame.example%2Fdoc)，第一个 [❶](cite:https%3A%2F%2Fsame.example%2Fdoc)。',
  );
  expect(markdown).not.toContain('[cite:');

  await act(async () => {
    renderer.root.findByProps({ testID: 'message-translation-copy' }).props.onPress();
  });
  expect(mockSetStringAsync).toHaveBeenCalledWith('第二个别名 [1]，第一个 [1]。');
  await act(async () => renderer.unmount());
});

it.each([
  { error: 'non_streaming_mode_unsupported', key: 'chat.errorPart.message.streamingRequired' },
  { error: 'failed', key: 'translation.error.failed' },
] as const)('shows $key for translation error $error', async ({ error, key }) => {
  mockTranslationState = {
    source: { messageId: 'm1', sourceHash: 'hash', text: 'Original' },
    state: { visible: true, status: 'error', language: 'zh-CN', content: '', error },
    store: { start: jest.fn(), cancel: jest.fn(), toggle: jest.fn() },
  };
  const message: MessageListItem = {
    id: 'm1',
    role: 'assistant',
    status: 'success',
    data: { parts: [{ type: 'text', text: 'Original' }] },
  };
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<MessageTranslationContent message={message} />);
  });
  try {
    expect(renderer.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children).toBe(
      key,
    );
  } finally {
    await act(async () => renderer.unmount());
  }
});
