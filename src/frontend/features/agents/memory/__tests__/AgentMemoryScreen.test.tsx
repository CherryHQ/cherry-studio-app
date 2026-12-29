import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentMemoryScreen } from '..';

const AGENT_ID = '10000000-0000-4000-8000-000000000001';
const mockToastShow = jest.fn();
const mockUpdateAgent = jest.fn();
const mockRefetch = jest.fn();
let mockAgent:
  | { id: string; mode: 'standard' | 'minimal' | 'pure'; memoryEnabled: boolean }
  | undefined;

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ agentId: AGENT_ID }),
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: () => ({
    agent: mockAgent,
    error: null,
    isLoading: false,
    refetch: mockRefetch,
  }),
  useAgentMutations: () => ({
    updateAgent: mockUpdateAgent,
  }),
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('@cherrystudio/ui/layout', () => {
  const { View } = jest.requireActual('react-native');
  return {
    StateRegion: ({ children }: { children: ReactNode }) => <View>{children}</View>,
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const { Text, View } = jest.requireActual('react-native');
  return {
    ContentState: {
      Loading: ({ title }: { title: string }) => <Text>{title}</Text>,
      Error: ({ title }: { title: string }) => <Text>{title}</Text>,
      Empty: ({ title, description }: { title: string; description?: string }) => (
        <View testID="pure-empty-state">
          <Text>{title}</Text>
          {description ? <Text>{description}</Text> : null}
        </View>
      ),
    },
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

jest.mock('@/frontend/components/AgentMemoryManager', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    AgentMemoryManager: ({
      agentId,
      memoryEnabled,
      onToggleEnabled,
    }: {
      agentId: string;
      memoryEnabled: boolean;
      onToggleEnabled?: (enabled: boolean) => void;
    }) => (
      <Pressable
        accessibilityState={{ checked: memoryEnabled }}
        onPress={() => onToggleEnabled?.(!memoryEnabled)}
        testID="mock-memory-manager"
      >
        <Text>{agentId}</Text>
      </Pressable>
    ),
  };
});

describe('AgentMemoryScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdateAgent.mockResolvedValue(undefined);
    mockAgent = { id: AGENT_ID, mode: 'standard', memoryEnabled: true };
  });

  it('shows unavailable empty state instead of editable manager for pure-mode Agents', () => {
    mockAgent = { id: AGENT_ID, mode: 'pure', memoryEnabled: true };
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AgentMemoryScreen />);
    });

    expect(renderer.root.findAllByProps({ testID: 'mock-memory-manager' })).toHaveLength(0);
    const texts = renderer.root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toContain('agent.memory.pureUnavailable');
    expect(texts).toContain('agent.mode.pure.description');
  });

  it('forwards toggle updates and shows a danger toast when updateAgent fails', async () => {
    mockUpdateAgent.mockRejectedValueOnce(new Error('DB write failed'));
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<AgentMemoryScreen />);
    });

    await act(async () => {
      renderer.root.findByProps({ testID: 'mock-memory-manager' }).props.onPress();
    });

    expect(mockUpdateAgent).toHaveBeenCalledWith(AGENT_ID, { memoryEnabled: false });
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'agent.toast.saveFailed',
      variant: 'danger',
    });
  });
});
