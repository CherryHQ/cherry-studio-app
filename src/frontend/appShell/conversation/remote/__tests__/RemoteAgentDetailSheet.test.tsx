import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RemoteAgentDetail, RemoteModelOption } from '@/shared/contracts/remoteAgent';

import type { AgentRef, AgentSummary } from '../../contracts';
import { RemoteAgentDetailSheet } from '../RemoteAgentDetailSheet';
import { useRemoteAgentDetail } from '../useRemoteAgentDetail';

const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockModelPickerOnSelect = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: () => null,
}));
jest.mock('@/frontend/components/ModelPicker', () => ({
  ModelPickerIcon: () => null,
}));
jest.mock('../RemoteModelPicker', () => ({
  RemoteModelPicker: (props: {
    open: boolean;
    onSelect: (model: RemoteModelOption) => void;
    onClose: () => void;
  }) => {
    const React = jest.requireActual('react');
    mockModelPickerOnSelect.mockImplementation(props.onSelect);
    return React.createElement('RemoteModelPickerMock', props);
  },
}));
jest.mock('../useRemoteAgentDetail', () => ({
  useRemoteAgentDetail: jest.fn(),
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  Inline: ({ children }: { children: ReactNode }) => children,
  StateRegion: ({ children }: { children: ReactNode }) => children,
  avatarMetrics: { control: 18 },
}));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const SectionItem = (props: Record<string, unknown>) => React.createElement('SectionItem', props);
  const SectionSelectItem = (props: Record<string, unknown>) =>
    React.createElement('SectionSelectItem', props);
  return {
    BottomSheet: ({ children, open, ...props }: { children: ReactNode; open: boolean }) =>
      React.createElement('BottomSheet', { ...props, open }, open ? children : null),
    ContentState: {
      Loading: () => React.createElement('Loading'),
      Error: (props: Record<string, unknown>) => React.createElement('ErrorState', props),
    },
    OptionPickerBottomSheet: (props: Record<string, unknown>) =>
      React.createElement('OptionPickerBottomSheet', props),
    Profile: {
      Details: ({ children }: { children: ReactNode }) => children,
      Header: ({ children }: { children: ReactNode }) => children,
      Identity: ({ children }: { children: ReactNode }) => children,
      Title: ({ children }: { children: ReactNode }) => React.createElement('Title', {}, children),
      Subtitle: (props: Record<string, unknown>) => React.createElement('Subtitle', props),
      Note: ({ children }: { children: ReactNode }) => React.createElement('Note', {}, children),
      avatarSize: 96,
    },
    Section: Object.assign(
      ({ children, ...props }: { children: ReactNode }) =>
        React.createElement('Section', props, children),
      {
        Item: SectionItem,
        SelectItem: SectionSelectItem,
      },
    ),
    Typography: {
      Body: ({ children }: { children: ReactNode }) => React.createElement('Body', {}, children),
      Compact: ({ children }: { children: ReactNode }) =>
        React.createElement('Compact', {}, children),
      Description: ({ children }: { children: ReactNode }) =>
        React.createElement('Description', {}, children),
    },
    useAlert: () => ({ alert: { confirm: mockAlertConfirm, show: jest.fn() } }),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

const baseAgent: AgentSummary = {
  id: 'agent-1',
  ref: 'agent-ref-1' as AgentRef,
  name: 'Claude Code',
  configuration: 'available',
  modelName: 'Claude Sonnet',
  modelIdentity: { providerId: 'local-agent:claude', modelId: 'sonnet' },
};

let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => renderer.unmount());
});

test('renders read-only fallback with desktop upgrade note when desktop lacks controls', () => {
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-1',
      agentType: 'local',
      name: 'Claude Code',
      modelDefaultKind: 'explicit',
      permission: { status: 'unavailable', options: [] },
      model: {
        providerId: 'local-agent:claude',
        modelId: 'sonnet',
        name: 'Claude Sonnet',
      },
    },
    supported: false,
    canEdit: false,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  expect(
    renderer.root.find(
      (node) => node.type === 'SectionItem' && node.props.testID === 'remote-agent-detail-model',
    ),
  ).toBeTruthy();
  expect(renderer.root.findAllByType('SectionSelectItem' as never)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'remote-agent-detail-permission' })).toHaveLength(
    0,
  );
  expect(renderer.root.findByType('Note' as never).props.children).toBe(
    'remoteAgent.detail.upgradeNote',
  );
  expect(renderer.root.findAllByType('RemoteModelPickerMock' as never)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'remote-agent-detail-switch' })).toHaveLength(0);
});

test('updates permission mode directly for safe modes and requires confirmation for bypassPermissions', async () => {
  const updateControls = jest.fn().mockResolvedValue({});
  const fullDetail: RemoteAgentDetail = {
    id: 'agent-1',
    agentType: 'claude-code',
    name: 'Claude Code',
    description: 'Built-in coding agent',
    instructions: 'Be concise.',
    modelDefaultKind: 'explicit',
    model: {
      providerId: 'anthropic',
      modelId: 'sonnet',
      name: 'Claude Sonnet',
    },
    permission: {
      status: 'available',
      currentMode: 'default',
      application: 'session',
      options: [
        { value: 'default', mode: 'default', name: 'Ask' },
        { value: 'plan', mode: 'plan', name: 'Plan' },
        {
          value: 'bypassPermissions',
          mode: 'bypassPermissions',
          name: 'Full Access',
          requiresConfirmation: true,
        },
      ],
    },
    reasoningEffort: 'medium',
    serviceTier: 'standard',
    skills: [{ id: 's1', name: 'Git', enabled: true }],
    mcps: [{ id: 'm1', name: 'Linear', enabled: false }],
    knowledgeBases: [{ id: 'k1', name: 'Docs', enabled: true }],
  };
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: fullDetail,
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls,
  });

  act(() => {
    renderer = create(
      <RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open sessionId="sess-1" />,
    );
  });

  // Open permission picker and pick 'plan'
  act(() => {
    renderer.root.findByProps({ testID: 'remote-agent-detail-permission' }).props.onPress();
  });
  const permissionPicker = renderer.root.findByProps({ testID: 'remote-agent-permission-picker' });
  expect(permissionPicker.props.open).toBe(true);
  // Nested OptionPickerBottomSheet inherits SheetPresentationContext, so parent active stays true.
  expect(renderer.root.findByProps({ testID: 'remote-agent-detail-sheet' }).props.active).toBe(
    true,
  );

  await act(async () => {
    permissionPicker.props.onValueChange('plan');
  });
  expect(mockAlertConfirm).not.toHaveBeenCalled();
  expect(updateControls).toHaveBeenCalledWith({ permissionMode: 'plan', sessionId: 'sess-1' });

  // Pick 'bypassPermissions' -> must require explicit confirmation before calling updateControls
  act(() => {
    permissionPicker.props.onValueChange('bypassPermissions');
  });
  expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
  expect(mockAlertConfirm.mock.calls[0][0]).toMatchObject({
    role: 'destructive',
    title: 'remoteAgent.permission.fullAccessConfirmTitle',
  });
  expect(updateControls).toHaveBeenCalledTimes(1);

  await act(async () => {
    await mockAlertConfirm.mock.calls[0][0].onConfirm();
  });
  expect(updateControls).toHaveBeenLastCalledWith({
    permissionMode: 'bypassPermissions',
    confirmedFullAccess: true,
    sessionId: 'sess-1',
  });

  // Reasoning effort and service tier update agent controls
  await act(async () => {
    renderer.root.findByProps({ testID: 'remote-agent-effort-picker' }).props.onValueChange('high');
  });
  expect(updateControls).toHaveBeenLastCalledWith({
    reasoningEffort: 'high',
    reasoningValidationModel: { providerId: 'anthropic', modelId: 'sonnet' },
  });

  await act(async () => {
    renderer.root
      .findByProps({ testID: 'remote-agent-service-tier-picker' })
      .props.onValueChange('fast');
  });
  expect(updateControls).toHaveBeenLastCalledWith({
    serviceTier: 'fast',
  });

  // Model selection opens RemoteModelPicker and saves default model
  act(() => {
    renderer.root.findByProps({ testID: 'remote-agent-detail-model' }).props.onPress();
  });
  expect(renderer.root.findByType('RemoteModelPickerMock' as never).props.open).toBe(true);
  await act(async () => {
    mockModelPickerOnSelect({
      providerId: 'openai',
      providerName: 'OpenAI',
      modelId: 'gpt-5.4',
      name: 'GPT-5.4',
    });
  });
  expect(updateControls).toHaveBeenLastCalledWith({
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
  });
});

test('triggers onPrepareControls and refetches when ACP permission modes are unavailable', async () => {
  const refetch = jest.fn().mockResolvedValue({});
  const onPrepareControls = jest.fn().mockResolvedValue(undefined);
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-1',
      agentType: 'local',
      name: 'ACP Agent',
      model: null,
      modelDefaultKind: 'native-default',
      permission: {
        status: 'unavailable',
        currentMode: 'default',
        options: [{ value: 'default', mode: 'default', name: 'Ask' }],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch,
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(
      <RemoteAgentDetailSheet
        agent={baseAgent}
        onClose={jest.fn()}
        onPrepareControls={onPrepareControls}
        open
        sessionId="sess-acp"
      />,
    );
  });

  await act(async () => {
    renderer.root.findByProps({ testID: 'remote-agent-detail-permission' }).props.onPress();
  });
  expect(onPrepareControls).toHaveBeenCalledTimes(1);
  expect(refetch).toHaveBeenCalledTimes(1);
});

test('allows resetting default model to CLI native default only for local agents with an explicit model', async () => {
  const updateControls = jest.fn().mockResolvedValue({});
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-local',
      agentType: 'local',
      name: 'Codex CLI',
      model: { providerId: 'local-agent:codex', modelId: 'gpt-5.3', name: 'GPT-5.3' },
      modelDefaultKind: 'explicit',
      permission: {
        status: 'available',
        currentMode: 'default',
        options: [{ value: 'default', mode: 'default', name: 'Ask' }],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls,
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  const resetRow = renderer.root.findByProps({ testID: 'remote-agent-detail-reset-model' });
  await act(async () => {
    resetRow.props.onPress();
  });
  expect(updateControls).toHaveBeenCalledWith({ model: null });

  // Built-in agents require a default model and must not expose CLI reset
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-builtin',
      agentType: 'claude-code',
      name: 'Built-in Agent',
      model: { providerId: 'anthropic', modelId: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
      modelDefaultKind: 'explicit',
      permission: {
        status: 'available',
        currentMode: 'default',
        options: [{ value: 'default', mode: 'default', name: 'Ask' }],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls,
  });

  act(() => {
    renderer.update(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });
  expect(renderer.root.findAllByProps({ testID: 'remote-agent-detail-reset-model' })).toHaveLength(
    0,
  );
  // Built-in agents with unset reasoningEffort default to 'default' and can configure it for the first time
  const effortRow = renderer.root.findByProps({ testID: 'remote-agent-detail-effort' });
  expect(effortRow.props.value).toBe('chat.reasoning.default');
  await act(async () => {
    renderer.root.findByProps({ testID: 'remote-agent-effort-picker' }).props.onValueChange('high');
  });
  expect(updateControls).toHaveBeenLastCalledWith({
    reasoningEffort: 'high',
    reasoningValidationModel: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  });
});

test('hides agent-level reasoning effort and service tier rows for local agents', () => {
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-local',
      agentType: 'local',
      name: 'Codex CLI',
      model: { providerId: 'local-agent:codex', modelId: 'gpt-5.4', name: 'GPT-5.4' },
      modelDefaultKind: 'explicit',
      permission: {
        status: 'available',
        currentMode: 'default',
        options: [{ value: 'default', mode: 'default', name: 'Ask' }],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  expect(renderer.root.findAllByProps({ testID: 'remote-agent-detail-effort' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'remote-agent-detail-service-tier' })).toHaveLength(
    0,
  );
});

test('suppresses duplicate runtime preset subtitle and uses large height for effort picker', () => {
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-codex',
      agentType: 'claude-code',
      name: 'Codex',
      localRuntime: {
        enabled: true,
        protocol: 'acp',
        presetId: 'codex',
        presetName: 'Codex',
        supportsGatewayModels: true,
      },
      model: { providerId: 'openai', modelId: 'gpt-5.4', name: 'GPT-5.4' },
      modelDefaultKind: 'explicit',
      permission: {
        status: 'available',
        currentMode: 'default',
        options: [{ value: 'default', mode: 'default', name: 'Ask' }],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  const subtitle = renderer.root.findByType('Subtitle' as never);
  expect(subtitle.props.group).toBeUndefined();
  const effortPicker = renderer.root.findByProps({ testID: 'remote-agent-effort-picker' });
  expect(effortPicker.props.size).toBe('large');
});

test('resets open sub-sheet on close and leaves permission picker unselected when currentMode is missing', () => {
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-1',
      agentType: 'local',
      name: 'ACP Agent',
      model: null,
      modelDefaultKind: 'native-default',
      permission: {
        status: 'available',
        options: [
          { value: 'default', mode: 'default', name: 'Ask' },
          { value: 'auto', mode: 'auto', name: 'Auto' },
        ],
      },
    },
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  const permissionPicker = renderer.root.findByProps({ testID: 'remote-agent-permission-picker' });
  expect(permissionPicker.props.selectedValue).toBeUndefined();

  // Open model sub-sheet -> parent BottomSheet becomes inactive.
  act(() => {
    renderer.root.findByProps({ testID: 'remote-agent-detail-model' }).props.onPress();
  });
  expect(renderer.root.findByProps({ testID: 'remote-agent-detail-sheet' }).props.active).toBe(
    false,
  );

  // Close and reopen parent sheet -> sub-sheet resets and parent is active again.
  act(() => {
    renderer.update(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open={false} />);
  });
  act(() => {
    renderer.update(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });
  expect(renderer.root.findByProps({ testID: 'remote-agent-detail-sheet' }).props.active).toBe(
    true,
  );
  expect(renderer.root.findByType('RemoteModelPickerMock' as never).props.open).toBe(false);

  // Opening permission picker and losing editability (e.g. disconnect) closes the picker cleanly.
  act(() => {
    renderer.root.findByProps({ testID: 'remote-agent-detail-permission' }).props.onPress();
  });
  expect(renderer.root.findByProps({ testID: 'remote-agent-permission-picker' }).props.open).toBe(
    true,
  );
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail: {
      id: 'agent-1',
      agentType: 'local',
      name: 'ACP Agent',
      model: null,
      modelDefaultKind: 'native-default',
      permission: {
        status: 'available',
        options: [
          { value: 'default', mode: 'default', name: 'Ask' },
          { value: 'auto', mode: 'auto', name: 'Auto' },
        ],
      },
    },
    supported: true,
    canEdit: false,
    isLoading: false,
    isError: false,
    isUpdating: false,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });
  act(() => {
    renderer.update(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });
  expect(renderer.root.findByProps({ testID: 'remote-agent-permission-picker' }).props.open).toBe(
    false,
  );
  expect(renderer.root.findByProps({ testID: 'remote-agent-detail-sheet' }).props.active).toBe(
    true,
  );
});

test('keeps editable select items and reset row mounted as disabled while saving controls', () => {
  const detail: RemoteAgentDetail = {
    id: 'agent-1',
    agentType: 'local',
    name: 'Claude Code',
    modelDefaultKind: 'explicit',
    model: { providerId: 'local-agent:claude', modelId: 'sonnet', name: 'Claude Sonnet' },
    permission: {
      status: 'available',
      currentMode: 'default',
      options: [
        { value: 'default', mode: 'default', name: 'Ask' },
        { value: 'auto', mode: 'auto', name: 'Auto' },
      ],
    },
  };
  jest.mocked(useRemoteAgentDetail).mockReturnValue({
    detail,
    supported: true,
    canEdit: true,
    isLoading: false,
    isError: false,
    isUpdating: true,
    refetch: jest.fn(),
    updateControls: jest.fn(),
  });

  act(() => {
    renderer = create(<RemoteAgentDetailSheet agent={baseAgent} onClose={jest.fn()} open />);
  });

  const modelRow = renderer.root.find(
    (node) =>
      node.type === 'SectionSelectItem' && node.props.testID === 'remote-agent-detail-model',
  );
  const resetRow = renderer.root.find(
    (node) =>
      node.type === 'SectionItem' && node.props.testID === 'remote-agent-detail-reset-model',
  );
  const permissionRow = renderer.root.find(
    (node) =>
      node.type === 'SectionSelectItem' && node.props.testID === 'remote-agent-detail-permission',
  );

  expect(modelRow.props.disabled).toBe(true);
  expect(resetRow.props.disabled).toBe(true);
  expect(permissionRow.props.disabled).toBe(true);

  // Opening a sub-sheet is blocked while an update is in flight.
  act(() => {
    modelRow.props.onPress();
    permissionRow.props.onPress();
  });
  expect(renderer.root.findByType('RemoteModelPickerMock' as never).props.open).toBe(false);
  expect(renderer.root.findByProps({ testID: 'remote-agent-permission-picker' }).props.open).toBe(
    false,
  );
});
