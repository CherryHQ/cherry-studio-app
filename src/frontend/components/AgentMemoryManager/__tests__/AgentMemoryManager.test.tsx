import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentMemoryManager } from '..';

const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockCreateEntry = jest.fn(async () => ({}));
const mockUpdateEntry = jest.fn(async () => ({}));
const mockDeleteEntry = jest.fn(async () => ({ deleted: true }));
const mockClearEntries = jest.fn(async () => ({ deletedCount: 2 }));
const mockOnToggleEnabled = jest.fn();

const mockEntries = [
  {
    id: 'entry-1',
    content: 'Use bullet points for status updates.',
    source: { kind: 'session' as const, sessionId: 's-1', sessionTitle: 'Weekly Sync' },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    sensitive: false,
  },
  {
    id: 'entry-2',
    content: 'Token: sk-1234567890abcdefghij',
    source: { kind: 'manual' as const },
    createdAt: 1_700_000_010_000,
    updatedAt: 1_700_000_010_000,
    sensitive: true,
  },
];

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentMemoryEntries: () => ({
    entries: mockEntries,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
  useAgentMemoryMutations: () => ({
    createEntry: mockCreateEntry,
    updateEntry: mockUpdateEntry,
    deleteEntry: mockDeleteEntry,
    clearEntries: mockClearEntries,
    isCreating: false,
    isUpdating: false,
    isDeleting: false,
    isClearing: false,
  }),
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
    locale: 'en-US',
    format: {
      dateTime: (date: Date) => date.toISOString().slice(0, 10),
    },
  }),
}));

jest.mock('@cherrystudio/app-icons/icons/trash-2', () => () => null);
jest.mock('@cherrystudio/ui/layout', () => {
  const { View } = jest.requireActual('react-native');
  return {
    ContentStack: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    Inline: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    ScrollPage: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    StateRegion: ({ children }: { children: ReactNode }) => <View>{children}</View>,
  };
});
jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable, Text, TextInput, View } = jest.requireActual('react-native');
  const Typography = Object.assign(
    ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
    {
      Body: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
      Caption: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
      Compact: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
    },
  );
  const Section = Object.assign(
    ({ children, title }: { children: ReactNode; title?: string }) => (
      <View>
        {title ? <Text>{title}</Text> : null}
        {children}
      </View>
    ),
    {
      Item: ({
        label,
        description,
        trailing,
        onPress,
        testID,
      }: {
        label?: ReactNode;
        description?: ReactNode;
        trailing?: ReactNode;
        onPress?: () => void;
        testID?: string;
      }) => (
        <View>
          <Pressable onPress={onPress} testID={testID}>
            {typeof label === 'string' ? <Text>{label}</Text> : label}
            {description}
          </Pressable>
          {trailing}
        </View>
      ),
      SwitchItem: ({
        label,
        value,
        onValueChange,
        testID,
      }: {
        label: string;
        value: boolean;
        onValueChange: (next: boolean) => void;
        testID?: string;
      }) => (
        <Pressable onPress={() => onValueChange(!value)} testID={testID}>
          <Text>{label}</Text>
        </Pressable>
      ),
    },
  );
  return {
    Badge: ({ label }: { label: string }) => <Text>{label}</Text>,
    BottomSheet: ({
      open,
      children,
      footer,
      testID,
    }: {
      open: boolean;
      children: ReactNode;
      footer?: ReactNode;
      testID?: string;
    }) =>
      open ? (
        <View testID={testID}>
          {children}
          {footer}
        </View>
      ) : null,
    Button: ({
      children,
      onPress,
      testID,
    }: {
      children?: ReactNode;
      onPress?: () => void;
      testID?: string;
    }) => (
      <Pressable onPress={onPress} testID={testID}>
        {typeof children === 'string' ? <Text>{children}</Text> : children}
      </Pressable>
    ),
    ContentState: {
      Loading: ({ title }: { title: string }) => <Text>{title}</Text>,
      Error: ({ title }: { title: string }) => <Text>{title}</Text>,
      Empty: ({ title }: { title: string }) => <Text>{title}</Text>,
    },
    Input: (props: Record<string, unknown>) => <TextInput {...props} />,
    LongText: {
      Editor: (props: Record<string, unknown>) => <TextInput {...props} />,
    },
    NoticeLine: ({ text, testID }: { text: string; testID?: string }) => (
      <Text testID={testID}>{text}</Text>
    ),
    Section,
    Typography,
    useAlert: () => ({ alert: { confirm: mockAlertConfirm, show: jest.fn() } }),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

describe('AgentMemoryManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows entries with source session, timestamp, sensitive badge, and disabled notice when paused', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AgentMemoryManager
          agentId="10000000-0000-4000-8000-000000000001"
          memoryEnabled={false}
          onToggleEnabled={mockOnToggleEnabled}
        />,
      );
    });

    const collectText = (value: unknown): string => {
      if (typeof value === 'string' || typeof value === 'number') return String(value);
      if (Array.isArray(value)) return value.map(collectText).join(' ');
      if (value && typeof value === 'object' && 'children' in value) {
        return collectText((value as { children: unknown }).children);
      }
      return '';
    };
    const text = renderer.root
      .findAllByType(Text)
      .map((node) => collectText(node.children))
      .join(' ');
    expect(text).toContain('Use bullet points for status updates.');
    expect(text).toContain('Weekly Sync');
    expect(text).toContain('2023-11-14');
    expect(text).toContain('agent.memory.sourceManual');
    expect(text).toContain('agent.memory.sensitiveBadge');
    expect(text).toContain('agent.memory.disabledNotice');

    act(() => {
      renderer.root
        .findByProps({ testID: 'agent-memory-manager-toggle' })
        .props.onValueChange(true);
    });
    expect(mockOnToggleEnabled).toHaveBeenCalledWith(true);
  });

  it('confirms sensitive content before saving and confirms delete/clear actions', async () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AgentMemoryManager
          agentId="10000000-0000-4000-8000-000000000001"
          memoryEnabled
          onToggleEnabled={mockOnToggleEnabled}
        />,
      );
    });

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-add' }).props.onPress();
    });
    act(() => {
      renderer.root
        .findByProps({ testID: 'agent-memory-editor-input' })
        .props.onChangeText('My api_key=secret123456');
    });
    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-editor-save' }).props.onPress();
    });
    expect(mockCreateEntry).not.toHaveBeenCalled();
    expect(mockAlertConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'agent.memory.sensitiveConfirmTitle' }),
    );
    await act(async () => {
      mockAlertConfirm.mock.calls[0][0].onConfirm();
    });
    expect(mockCreateEntry).toHaveBeenCalledWith({
      content: 'My api_key=secret123456',
      source: { kind: 'manual' },
    });

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-delete-entry-1' }).props.onPress();
    });
    await act(async () => {
      mockAlertConfirm.mock.calls[1][0].onConfirm();
    });
    expect(mockDeleteEntry).toHaveBeenCalledWith('entry-1');

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-clear' }).props.onPress();
    });
    await act(async () => {
      mockAlertConfirm.mock.calls[2][0].onConfirm();
    });
    expect(mockClearEntries).toHaveBeenCalled();
  });

  it('switches to an inline editor instead of opening a nested BottomSheet when inSheet is true', async () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AgentMemoryManager
          agentId="10000000-0000-4000-8000-000000000001"
          inSheet
          memoryEnabled
          onToggleEnabled={mockOnToggleEnabled}
        />,
      );
    });

    expect(renderer.root.findAllByProps({ testID: 'agent-memory-editor-sheet' })).toHaveLength(0);

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-add' }).props.onPress();
    });
    expect(renderer.root.findAllByProps({ testID: 'agent-memory-editor-sheet' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'agent-memory-editor-inline' })).toBeDefined();

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-editor-cancel' }).props.onPress();
    });
    expect(renderer.root.findAllByProps({ testID: 'agent-memory-editor-inline' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'agent-memory-add' })).toBeDefined();

    act(() => {
      renderer.root.findByProps({ testID: 'agent-memory-item-entry-1' }).props.onPress();
    });
    expect(renderer.root.findAllByProps({ testID: 'agent-memory-editor-sheet' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'agent-memory-editor-inline' })).toBeDefined();
    act(() => {
      renderer.root
        .findByProps({ testID: 'agent-memory-editor-input' })
        .props.onChangeText('Prefer concise tables.');
    });
    await act(async () => {
      renderer.root.findByProps({ testID: 'agent-memory-editor-save' }).props.onPress();
    });
    expect(mockUpdateEntry).toHaveBeenCalledWith({
      entryId: 'entry-1',
      input: { content: 'Prefer concise tables.' },
    });
    expect(renderer.root.findAllByProps({ testID: 'agent-memory-editor-inline' })).toHaveLength(0);
  });
});
