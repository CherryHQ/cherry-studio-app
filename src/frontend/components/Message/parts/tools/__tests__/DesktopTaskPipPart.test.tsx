import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import type {
  RemoteDispatchReceipt,
  RemoteSessionLivePreview,
} from '@/shared/contracts/remoteAgent';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { withCherryMeta } from '@/shared/data/types/uiParts';

import { DesktopTaskPipPart } from '../DesktopTaskPipPart';
import type { ToolMessagePart } from '../toolPartState';

let mockLivePreview: RemoteSessionLivePreview | undefined;
let mockAvatarUri: string | undefined;
let mockRecoveredDispatch: RemoteDispatchReceipt | undefined;
const mockUseRecoveredRemoteDispatch = jest.fn(
  (_connectionId?: string, _draftId?: string, _operationId?: string) => mockRecoveredDispatch,
);
const mockOpenSheet = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  OpenRemoteSessionSheetContext: jest.requireActual('react').createContext(undefined),
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    AgentAvatar: (props: { emoji?: string; name: string; size?: number; uri?: string }) =>
      createElement(View, { ...props, testID: 'desktop-agent-avatar' }),
  };
});

jest.mock('../desktopTaskPipHooks', () => ({
  ...jest.requireActual('../desktopTaskPipHooks'),
  useDesktopAgentAvatarUri: () => mockAvatarUri,
  useLiveRemoteSessionPreview: () => mockLivePreview,
  useRecoveredRemoteDispatch: (connectionId?: string, draftId?: string, operationId?: string) =>
    mockUseRecoveredRemoteDispatch(connectionId, draftId, operationId),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text: MockText, View: MockView } = jest.requireActual('react-native');
  return {
    TaskCard: (props: {
      action?: { accessibilityLabel: string; onPress: () => void; testID?: string };
      metadata?: string;
      notice?: string;
      renderAvatar?: (size: number) => React.ReactNode;
      state: string;
      status: string;
      title: string;
    }) =>
      createElement(
        props.action ? Pressable : MockView,
        {
          accessibilityLabel: props.action?.accessibilityLabel,
          onPress: props.action?.onPress,
          state: props.state,
          testID: props.action?.testID ?? 'readonly-task-card',
        },
        props.renderAvatar?.(20),
        createElement(MockText, null, props.title),
        createElement(MockText, null, props.status),
        props.notice ? createElement(MockText, null, props.notice) : null,
        props.metadata ? createElement(MockText, null, props.metadata) : null,
      ),
  };
});

const baseOutput: DesktopDispatchResult = {
  status: 'dispatched',
  connectionId: 'conn-uuid-1',
  connectionName: 'Mac Studio',
  agentId: 'agent-uuid-1',
  agentName: 'Builder',
  agentEmoji: '🤖',
  agentAvatar: {
    mediaType: 'image/webp',
    lightDigest: 'a'.repeat(64),
  },
  workspace: { kind: 'registered', id: 'ws-uuid-1', name: 'cherry-studio-app' },
  workspaceName: 'cherry-studio-app',
  sessionId: 'session-1',
  title: 'Polish task cards',
  promptPreview: '**Update** the desktop dispatch receipt.',
  attachments: [
    {
      fileEntryId: '00000000-0000-7000-8000-000000000001',
      name: 'spec.md',
      mediaType: 'text/markdown',
    },
  ],
};

function makePart(overrides: Partial<ToolMessagePart> = {}): ToolMessagePart {
  return {
    type: 'dynamic-tool',
    toolName: 'desktop_dispatch_task',
    toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
    toolCallId: 'call-1',
    state: 'output-available',
    input: {},
    output: baseOutput,
    ...overrides,
  } as ToolMessagePart;
}

describe('DesktopTaskPipPart', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockLivePreview = undefined;
    mockAvatarUri = undefined;
    mockRecoveredDispatch = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function render(part: ToolMessagePart) {
    act(() => {
      renderer = create(
        <OpenRemoteSessionSheetContext value={mockOpenSheet}>
          <DesktopTaskPipPart part={part} />
        </OpenRemoteSessionSheetContext>,
      );
    });
    return renderer!.root
      .findAllByType(Text)
      .map((node) => node.props.children)
      .filter((child): child is string => typeof child === 'string');
  }

  test('renders remote Agent avatar, cleaned metadata, and approval notice on lightweight TaskCard', () => {
    mockAvatarUri = 'file:///cache/RemoteAgentAvatars/builder.webp';
    mockLivePreview = {
      connectionStatus: 'ready',
      current: true,
      executionState: 'awaiting-approval',
      pendingInteraction: { id: 'a1', kind: 'decision', title: 'Run git push' },
    };
    const texts = render(makePart());

    expect(texts).toContain('Polish task cards');
    expect(texts).toContain('desktopDispatch.pip.status.awaiting-approval');
    expect(texts).toContain('desktopDispatch.pip.pendingApproval:{"title":"Run git push"}');
    expect(texts).toContain(
      'Mac Studio · Builder · cherry-studio-app · desktopDispatch.pip.attachments:{"count":1}',
    );
    const avatar = renderer!.root.findByProps({ testID: 'desktop-agent-avatar' });
    expect(avatar.props).toMatchObject({
      emoji: '🤖',
      name: 'Builder',
      size: 20,
      uri: 'file:///cache/RemoteAgentAvatars/builder.webp',
    });

    const card = renderer!.root.findByProps({ testID: 'desktop-task-pip-card' });
    act(() => card.props.onPress());
    expect(mockOpenSheet).toHaveBeenCalledWith({
      connectionId: 'conn-uuid-1',
      agentId: 'agent-uuid-1',
      sessionId: 'session-1',
    });
  });

  test('omits opaque fallback IDs, falls back from avatar when agent identity is unknown, and translates failure codes', () => {
    const texts = render(
      makePart({
        output: {
          ...baseOutput,
          status: 'rejected',
          sessionId: undefined,
          agentName: baseOutput.agentId,
          agentEmoji: undefined,
          agentAvatar: undefined,
          workspaceName: 'ws-uuid-1',
          error: 'DESKTOP_TIMEOUT',
          errorMessage: 'Raw internal English timeout',
        },
      }),
    );

    expect(texts).toContain('Mac Studio · desktopDispatch.pip.attachments:{"count":1}');
    expect(texts).toContain('desktopDispatch.pip.error.timeout');
    expect(texts).not.toContain('Raw internal English timeout');
    expect(texts.some((text) => text.includes('agent-uuid-1') || text.includes('ws-uuid-1'))).toBe(
      false,
    );
    expect(renderer!.root.findAllByProps({ testID: 'desktop-agent-avatar' })).toHaveLength(0);
  });

  test('falls back to TaskCard default icon when a named agent has neither cached avatar URI nor emoji', () => {
    render(
      makePart({
        output: {
          ...baseOutput,
          agentName: 'Builder',
          agentEmoji: undefined,
          agentAvatar: undefined,
        },
      }),
    );

    expect(renderer!.root.findAllByProps({ testID: 'desktop-agent-avatar' })).toHaveLength(0);
  });

  test('observes recovered dispatch terminal status for pending_confirmation even when sessionId is present', () => {
    mockRecoveredDispatch = {
      id: 'op-1',
      draftId: 'draft-1',
      sessionId: 'session-1',
      status: 'rejected',
      error: 'DESKTOP_TIMEOUT',
    };

    const texts = render(
      makePart({
        output: {
          ...baseOutput,
          status: 'pending_confirmation',
          sessionId: 'session-1',
          draftId: 'draft-1',
          operationId: 'op-1',
        },
      }),
    );

    expect(mockUseRecoveredRemoteDispatch).toHaveBeenCalledWith('conn-uuid-1', 'draft-1', 'op-1');
    expect(texts).toContain('desktopDispatch.pip.status.failed');
    expect(texts).toContain('desktopDispatch.pip.error.timeout');
    expect(renderer!.root.findAllByProps({ testID: 'desktop-task-pip-card' })).toHaveLength(0);
  });

  test('renders non-output states cleanly without raw tool JSON and preserves interrupted unfinished status', () => {
    const denied = render(
      makePart({
        state: 'output-denied',
        input: {
          connection_id: 'conn-uuid-1',
          agent_id: 'agent-uuid-1',
          title: 'Deploy release',
          text: 'Run deployment script',
        },
        output: undefined,
      }),
    );

    expect(denied).toContain('Deploy release');
    expect(denied).toContain('desktopDispatch.pip.status.denied');
    expect(
      denied.some((text) => text.includes('conn-uuid-1') || text.includes('agent-uuid-1')),
    ).toBe(false);

    const interrupted = render(
      withCherryMeta(
        makePart({
          state: 'output-error',
          input: {
            connection_id: 'conn-uuid-1',
            agent_id: 'agent-uuid-1',
            title: 'Deploy release',
            text: 'Run deployment script',
          },
          output: undefined,
        }) as unknown as Extract<CherryMessagePart, { type: 'dynamic-tool' }>,
        { settledByApp: true },
      ) as ToolMessagePart,
    );

    expect(interrupted).toContain('Deploy release');
    expect(interrupted).toContain('chat.tool.unfinished');
    expect(interrupted).toContain('chat.tool.unfinishedDetail');
    expect(interrupted).not.toContain('desktopDispatch.pip.status.failed');
  });
});
