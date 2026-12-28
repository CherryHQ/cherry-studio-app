import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentAvatarPickerSheet } from '@/frontend/components/Avatar';

import { AgentCreateScreen } from '..';

const mockDismissTo = jest.fn();
const mockReplace = jest.fn();
const mockStart = jest.fn();
const mockCancel = jest.fn();
const mockToastShow = jest.fn();
let mockDefaultModelPreference: string | null = 'openai::gpt-5';
let mockProgress = {
  phase: 'instructions',
  prompt: 'Thinking...',
  promptDone: false,
  toolsDone: false,
  toolPicks: [],
  skillsDone: false,
  skillPicks: [],
  hasAvailableSkills: false,
  savingDone: false,
};

jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  usePathname: () => '/agents/new',
  useRouter: () => ({
    dismissTo: (...args: unknown[]) => mockDismissTo(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const motionBuilder = () => {
    const chain = {
      duration: () => chain,
      easing: () => chain,
      reduceMotion: () => undefined,
    };
    return chain;
  };
  return {
    __esModule: true,
    default: { View },
    Easing: {
      bezier: () => () => 0,
      linear: () => 0,
    },
    FadeIn: motionBuilder(),
    FadeInDown: motionBuilder(),
    FadeOut: motionBuilder(),
    LinearTransition: motionBuilder(),
    ReduceMotion: { Always: 'always', Never: 'never', System: 'system' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) => ({
      value: initial,
      get: () => initial,
      set: jest.fn(),
    }),
    withRepeat: (v: unknown) => v,
    withSequence: (v: unknown) => v,
    withSpring: (v: unknown) => v,
    withTiming: (v: unknown) => v,
  };
});
jest.mock('react-native-keyboard-controller', () => {
  const { ScrollView, View } = jest.requireActual('react-native');
  return { KeyboardAwareScrollView: ScrollView, KeyboardStickyView: View };
});
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    success: jest.fn(),
  },
}));
jest.mock('@test/cherry-ui/input', () => jest.requireActual('@test/cherry-ui').forward('Input'));
jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}));
jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useAmbientMotion: (active: boolean) => active,
  useLiveReducedMotion: () => false,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { Pressable, Text: RNText, TextInput, View } = jest.requireActual('react-native');
  return {
    AgentCreation: jest.requireActual('@cherrystudio/ui/components').AgentCreation,
    Button: ({
      children,
      disabled,
      onPress,
      testID,
    }: {
      children: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
      testID?: string;
    }) => (
      <Pressable disabled={disabled} onPress={onPress} testID={testID}>
        <RNText>{children}</RNText>
      </Pressable>
    ),
    Input: TextInput,
    Section: Object.assign(({ children }: { children: ReactNode }) => <View>{children}</View>, {
      Item: ({
        label,
        onPress,
        testID,
        value,
      }: {
        label: string;
        onPress?: () => void;
        testID?: string;
        value?: string;
      }) => (
        <Pressable onPress={onPress} testID={testID}>
          <RNText>{label}</RNText>
          <RNText>{value}</RNText>
        </Pressable>
      ),
      SelectItem: ({
        label,
        onPress,
        testID,
        value,
      }: {
        label: string;
        onPress?: () => void;
        testID?: string;
        value?: string;
      }) => (
        <Pressable onPress={onPress} testID={testID}>
          <RNText>{label}</RNText>
          <RNText>{value}</RNText>
        </Pressable>
      ),
    }),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});
jest.mock('@/frontend/appShell/header', () => {
  const { Pressable, Text: RNText, View } = jest.requireActual('react-native');
  return {
    RouteHeader: ({
      rightActions,
      title,
    }: {
      rightActions?: { key: string; label: string; onPress: () => void }[];
      title: string;
    }) => (
      <View>
        <RNText testID="route-header-title">{title}</RNText>
        {rightActions?.map((action) => (
          <Pressable
            key={action.key}
            onPress={action.onPress}
            testID={`header-action-${action.key}`}
          >
            <RNText>{action.label}</RNText>
          </Pressable>
        ))}
      </View>
    ),
  };
});
jest.mock('@/frontend/appShell/navigation', () => ({
  useOpenProviderSetup: () => jest.fn(),
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockDefaultModelPreference, jest.fn()],
}));
jest.mock('@/frontend/hooks/mcp/useMcpServers', () => ({
  useMcpServersApi: () => ({ servers: [] }),
}));
jest.mock('@/frontend/hooks/skill', () => ({
  useSkillsApi: () => ({ skills: [] }),
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentAutoCreate: () => ({
    cancel: mockCancel,
    progress: mockProgress,
    start: (...args: unknown[]) => mockStart(...args),
  }),
  useCelebrationHold: (active: boolean) => active,
}));
jest.mock('@/frontend/components/Avatar', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return {
    AgentAvatar: ({ avatar, cherryState }: { avatar?: string | null; cherryState?: string }) => (
      <RNText testID="agent-avatar-mock">{`${avatar ?? ''}:${cherryState ?? ''}`}</RNText>
    ),
    AgentAvatarButton: () => null,
    AgentAvatarPickerSheet: () => null,
  };
});
jest.mock('@/frontend/components/ModelPicker', () => ({
  ModelPickerDrawer: () => null,
  ModelPickerIcon: () => null,
  useModelPickerData: () => ({
    getModelItem: (id: string | null) =>
      id
        ? {
            model: { id, name: 'GPT-5' },
            modelId: id,
            provider: { id: 'openai', name: 'OpenAI' },
          }
        : undefined,
  }),
}));
jest.mock('@/frontend/components/AgentEditor', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return {
    AgentEditor: ({
      initialDraft,
    }: {
      initialDraft?: { avatar?: string | null; instructions?: string; name?: string };
    }) => (
      <RNText testID="manual-agent-editor">
        {`${initialDraft?.name ?? ''}|${initialDraft?.instructions ?? ''}|${initialDraft?.avatar ?? ''}`}
      </RNText>
    ),
  };
});

describe('AgentCreateScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCancel.mockReturnValue(true);
    mockDefaultModelPreference = 'openai::gpt-5';
  });

  it('renders avatar, name, optional purpose, and model, and enables submit once named', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });

    const submitButton = tree.root.findByProps({ testID: 'agent-create-submit-button' });
    expect(submitButton.props.disabled).toBe(true);

    const avatar = tree.root.findByProps({ testID: 'agent-create-avatar-button' });
    expect(avatar.props).toMatchObject({ avatar: 'cherry-ip:sprout:emerald', animated: true });
    expect(tree.root.findAllByProps({ testID: 'agent-create-random-avatar-button' })).toHaveLength(
      0,
    );
    expect(tree.root.findAllByProps({ testID: 'agent-create-emoji-button' })).toHaveLength(0);
    act(() => avatar.props.onPress());
    const picker = tree.root.findByType(AgentAvatarPickerSheet);
    expect(picker.props.open).toBe(true);
    expect(avatar.props.animated).toBe(false);
    act(() => {
      picker.props.onSelectAvatar('cherry-ip:whale:cobalt');
      picker.props.onClose();
    });
    expect(avatar.props).toMatchObject({ avatar: 'cherry-ip:whale:cobalt', animated: true });

    await act(async () => {
      tree.root.findByProps({ testID: 'agent-create-name-input' }).props.onChangeText('Code Buddy');
      tree.root
        .findByProps({ testID: 'agent-create-purpose-input' })
        .props.onChangeText('Review TypeScript PRs');
    });

    expect(tree.root.findByProps({ testID: 'agent-create-submit-button' }).props.disabled).toBe(
      false,
    );
    act(() => {
      tree.unmount();
    });
  });

  it('transitions Entry -> Working -> Result and supports Start chatting and Customize', async () => {
    let resolveStart!: (value: unknown) => void;
    mockStart.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStart = resolve;
        }),
    );

    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'agent-create-name-input' }).props.onChangeText('Researcher');
    });

    act(() => {
      tree.root.findByProps({ testID: 'agent-create-submit-button' }).props.onPress();
    });

    expect(tree.root.findByProps({ testID: 'agent-create-working-view' })).toBeTruthy();

    await act(async () => {
      resolveStart({
        status: 'created',
        summary: {
          id: 'agent-123',
          name: 'Researcher',
          avatar: 'cherry-ip:sprout:emerald',
          avatarUri: null,
          description: 'Finds papers quickly.',
          instructionsState: 'generated',
          model: 'openai::gpt-5',
          mode: 'standard',
          toolApprovalMode: 'auto',
          mcpServerNames: [],
          skillNames: [],
          usedFallback: false,
        },
      });
    });

    expect(tree.root.findByProps({ testID: 'agent-create-result-view' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'agent-avatar-mock' }).props.children).toContain(
      ':success',
    );

    act(() => {
      tree.root.findByProps({ testID: 'agent-create-start-chat-button' }).props.onPress();
    });
    expect(mockDismissTo).toHaveBeenCalledTimes(1);

    act(() => {
      tree.root.findByProps({ testID: 'agent-create-customize-button' }).props.onPress();
    });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/agents/[agentId]/edit',
      params: { agentId: 'agent-123' },
    });

    act(() => {
      tree.unmount();
    });
  });

  it('keeps the next attempt visible when a cancelled generation settles late', async () => {
    let finishFirst!: (value: unknown) => void;
    mockStart
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockImplementationOnce(() => new Promise(() => undefined));

    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'agent-create-name-input' }).props.onChangeText('Researcher');
    });

    act(() => {
      tree.root.findByProps({ testID: 'agent-create-submit-button' }).props.onPress();
    });
    expect(tree.root.findByProps({ testID: 'agent-create-working-view' })).toBeTruthy();

    act(() => {
      tree.root.findByProps({ testID: 'header-action-cancel' }).props.onPress();
    });
    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ testID: 'agent-create-submit-button' })).toBeTruthy();
    act(() => {
      tree.root.findByProps({ testID: 'agent-create-submit-button' }).props.onPress();
    });
    await act(async () => finishFirst({ status: 'cancelled' }));
    expect(tree.root.findByProps({ testID: 'agent-create-working-view' })).toBeTruthy();
    expect(mockStart).toHaveBeenCalledTimes(2);

    act(() => {
      tree.unmount();
    });
  });

  it('carries the selected emoji and text from the shared avatar entry into manual creation', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'agent-create-name-input' }).props.onChangeText('Planner');
      tree.root
        .findByProps({ testID: 'agent-create-purpose-input' })
        .props.onChangeText('Weekly sprint planning');
    });

    act(() => {
      tree.root.findByProps({ testID: 'agent-create-avatar-button' }).props.onPress();
    });
    const picker = tree.root.findByType(AgentAvatarPickerSheet);
    expect(picker.props.open).toBe(true);
    act(() => {
      picker.props.onSelectAvatar('🗓️');
      picker.props.onClose();
    });
    expect(picker.props.open).toBe(false);
    expect(tree.root.findByProps({ testID: 'agent-create-avatar-button' }).props.avatar).toBe('🗓️');
    expect(mockStart).not.toHaveBeenCalled();

    act(() => {
      tree.root.findByProps({ testID: 'header-action-manual' }).props.onPress();
    });

    const manualText = tree.root.findByProps({ testID: 'manual-agent-editor' }).props.children;
    expect(manualText).toContain('Planner|Weekly sprint planning|🗓️');
    act(() => {
      tree.unmount();
    });
  });

  it('retains a replacement emoji and the name on save failure', async () => {
    mockStart.mockResolvedValueOnce({ status: 'save-failed' });
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });
    const picker = tree.root.findByType(AgentAvatarPickerSheet);
    act(() => {
      tree.root.findByProps({ testID: 'agent-create-name-input' }).props.onChangeText('Analyst');
      tree.root.findByProps({ testID: 'agent-create-avatar-button' }).props.onPress();
    });
    expect(picker.props.open).toBe(true);
    act(() => {
      picker.props.onSelectImage('file:///old.jpg');
      picker.props.onClose();
    });
    expect(picker.props.currentAvatar).toBeNull();
    act(() => {
      tree.root.findByProps({ testID: 'agent-create-avatar-button' }).props.onPress();
    });
    act(() => {
      picker.props.onSelectAvatar('📈');
      picker.props.onClose();
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'agent-create-submit-button' }).props.onPress();
    });
    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({
        avatar: '📈',
        avatarUri: null,
        name: 'Analyst',
      }),
    );
    expect(tree.root.findByType(AgentAvatarPickerSheet).props.currentAvatar).toBe('📈');
    expect(tree.root.findByProps({ testID: 'agent-create-name-input' }).props.value).toBe(
      'Analyst',
    );
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'agent.toast.saveFailed',
      variant: 'danger',
    });
    act(() => tree.unmount());
  });

  it('renders empty state texts cleanly', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<AgentCreateScreen />);
    });
    const titles = tree.root.findAllByType(Text).map((node) => node.props.children);
    expect(titles).toContain('agent.create.title');
    act(() => {
      tree.unmount();
    });
  });
});
