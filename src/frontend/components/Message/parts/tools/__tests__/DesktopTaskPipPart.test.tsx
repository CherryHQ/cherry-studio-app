import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import type { RemoteSessionLivePreview } from '@/shared/contracts/remoteAgent';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { withCherryMeta } from '@/shared/data/types/uiParts';

import { DesktopTaskPipPart } from '../DesktopTaskPipPart';
import type { ToolMessagePart } from '../toolPartState';

let mockLivePreview: RemoteSessionLivePreview | undefined;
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

jest.mock('../desktopTaskPipHooks', () => ({
  ...jest.requireActual('../desktopTaskPipHooks'),
  useLiveRemoteSessionPreview: () => mockLivePreview,
  useRecoveredRemoteDispatch: () => undefined,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text: MockText, View: MockView } = jest.requireActual('react-native');
  return {
    TaskCard: (props: {
      action?: { accessibilityLabel: string; onPress: () => void; testID?: string };
      actionLabel?: string;
      attachments?: string;
      metadata?: string;
      notice?: string;
      state: string;
      status: string;
      summary?: string;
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
        createElement(MockText, null, props.title),
        createElement(MockText, null, props.status),
        props.summary ? createElement(MockText, null, props.summary) : null,
        props.notice ? createElement(MockText, null, props.notice) : null,
        props.actionLabel ? createElement(MockText, null, props.actionLabel) : null,
        props.metadata ? createElement(MockText, null, props.metadata) : null,
        props.attachments ? createElement(MockText, null, props.attachments) : null,
      ),
  };
});

const baseOutput: DesktopDispatchResult = {
  status: 'dispatched',
  connectionId: 'conn-uuid-1',
  connectionName: 'Mac Studio',
  agentId: 'agent-uuid-1',
  agentName: 'Builder',
  workspace: { kind: 'registered', id: 'ws-uuid-1', name: 'cherry-studio-app' },
  workspaceName: 'cherry-studio-app',
  sessionId: 'session-1',
  title: 'Polish task cards',
  promptPreview: '**Update** the desktop dispatch receipt and quick bar.',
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

  test('renders cleaned summary, attachments, metadata, and strong approval notice without hiding target info', () => {
    mockLivePreview = {
      connectionStatus: 'ready',
      current: true,
      executionState: 'awaiting-approval',
      pendingInteraction: { id: 'a1', kind: 'decision', title: 'Run git push' },
    };
    const texts = render(makePart());

    expect(texts).toContain('Polish task cards');
    expect(texts).toContain('desktopDispatch.pip.status.awaiting-approval');
    expect(texts).toContain('Update the desktop dispatch receipt and quick bar.');
    expect(texts).toContain('desktopDispatch.pip.pendingApproval:{"title":"Run git push"}');
    expect(texts).toContain('desktopDispatch.pip.resolveAction');
    expect(texts).toContain('Mac Studio · Builder · cherry-studio-app');
    expect(texts).toContain('desktopDispatch.pip.attachments:{"count":1}');

    const card = renderer!.root.findByProps({ testID: 'desktop-task-pip-card' });
    act(() => card.props.onPress());
    expect(mockOpenSheet).toHaveBeenCalledWith({
      connectionId: 'conn-uuid-1',
      agentId: 'agent-uuid-1',
      sessionId: 'session-1',
    });
  });

  test('omits opaque fallback IDs and translates closed backend failure codes', () => {
    const texts = render(
      makePart({
        output: {
          ...baseOutput,
          status: 'rejected',
          sessionId: undefined,
          agentName: baseOutput.agentId,
          workspaceName: 'ws-uuid-1',
          error: 'DESKTOP_TIMEOUT',
          errorMessage: 'Raw internal English timeout',
        },
      }),
    );

    expect(texts).toContain('Mac Studio');
    expect(texts).toContain('desktopDispatch.pip.error.timeout');
    expect(texts).not.toContain('Raw internal English timeout');
    expect(texts.some((text) => text.includes('agent-uuid-1') || text.includes('ws-uuid-1'))).toBe(
      false,
    );
  });

  test('renders non-output states as clean TaskCard receipts instead of raw tool JSON', () => {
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
    expect(denied).toContain('Run deployment script');
    expect(
      denied.some((text) => text.includes('conn-uuid-1') || text.includes('agent-uuid-1')),
    ).toBe(false);
  });

  test('preserves unfinished unknown-result status when an in-flight dispatch is interrupted by the app', () => {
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
