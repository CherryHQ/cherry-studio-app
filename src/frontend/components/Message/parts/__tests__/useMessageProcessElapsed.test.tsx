import type { ReactNode } from 'react';
import { AppState, type AppStateStatus, Text } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MessageListLiveTailProvider } from '../../list/MessageListLiveTailContext';
import type { MessageListItem } from '../../types';
import { ProcessGroupPart } from '../ProcessGroupPart';
import type { ToolMessagePart } from '../tools/toolPartState';
import { useMessageProcessElapsed } from '../useMessageProcessElapsed';

let mockOcrState:
  | { status: 'recognizing'; kind: 'image' | 'pdf'; completedPages: number; totalPages: number }
  | undefined;
let mockTranscriptionActivity:
  | { progress?: { completedSeconds: number; totalSeconds: number } }
  | undefined;
let toolGroupRenderCount = 0;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { seconds?: number; count?: number }) =>
      key === 'chat.process.elapsed'
        ? `${values?.seconds} s`
        : values?.count === undefined
          ? key
          : `${key}:${values.count}`,
  }),
}));

jest.mock('@/frontend/hooks/file', () => ({
  useFileOcrState: () => mockOcrState,
  useAudioTranscriptionActivity: () => mockTranscriptionActivity,
}));

jest.mock('../../list/MessageListDisclosureContext', () => ({
  useMessageListDisclosureToggle: () => jest.fn(),
}));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [true],
}));

jest.mock('../MessagePartRenderer', () => ({
  MessagePartRenderer: () => null,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Text: MockText, View: MockView } = jest.requireActual('react-native');
  return {
    MessagePart: {
      Process: ({ children, statusText }: { children: ReactNode; statusText?: ReactNode }) =>
        createElement(
          MockView,
          null,
          statusText ? createElement(MockText, { testID: 'process-elapsed' }, statusText) : null,
          children,
        ),
      ToolGroup: ({
        children,
        statusText,
        title,
      }: {
        children?: ReactNode;
        statusText?: ReactNode;
        title: string;
      }) => {
        toolGroupRenderCount += 1;
        return createElement(
          MockView,
          { testID: 'tool-group' },
          createElement(MockText, { testID: 'tool-group-title' }, title),
          statusText ? createElement(MockText, { testID: 'tool-group-status' }, statusText) : null,
          children,
        );
      },
    },
  };
});

function ElapsedProbe({
  startedAt,
  isRunning,
}: {
  startedAt: number | undefined;
  isRunning: boolean;
}) {
  const label = useMessageProcessElapsed(startedAt, isRunning);
  return <Text testID="elapsed-label">{label ?? ''}</Text>;
}

describe('useMessageProcessElapsed', () => {
  let renderer: ReactTestRenderer | undefined;
  let originalAppState: typeof AppState.currentState;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(10_000);
    mockOcrState = undefined;
    mockTranscriptionActivity = undefined;
    toolGroupRenderCount = 0;
    originalAppState = AppState.currentState;
    AppState.currentState = 'active';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    AppState.currentState = originalAppState;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('ticks smoothly every second and aligns sub-second start offsets to 1-second boundaries', () => {
    jest.setSystemTime(10_600);
    act(() => {
      renderer = create(<ElapsedProbe startedAt={10_000} isRunning />);
    });

    const readText = () => renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children;
    expect(readText()).toBe('0 s');

    act(() => {
      jest.advanceTimersByTime(399);
    });
    expect(readText()).toBe('0 s');

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(readText()).toBe('1 s');

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(readText()).toBe('2 s');

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(readText()).toBe('3 s');
  });

  it('pauses ticks while scrolled away from the live tail and catches up on return', () => {
    const draw = (isVisible: boolean) => (
      <MessageListLiveTailProvider isVisible={isVisible}>
        <ElapsedProbe startedAt={10_000} isRunning />
      </MessageListLiveTailProvider>
    );

    act(() => {
      renderer = create(draw(true));
    });
    const readText = () => renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children;
    expect(readText()).toBe('0 s');

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(readText()).toBe('1 s');

    act(() => {
      renderer!.update(draw(false));
    });
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      jest.advanceTimersByTime(4_300);
    });
    expect(readText()).toBe('1 s');

    act(() => {
      renderer!.update(draw(true));
    });
    expect(readText()).toBe('5 s');

    act(() => {
      jest.advanceTimersByTime(700);
    });
    expect(readText()).toBe('6 s');
  });

  it('pauses ticks in the background and catches up when AppState becomes active', () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });

    act(() => {
      renderer = create(<ElapsedProbe startedAt={10_000} isRunning />);
    });
    const readText = () => renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children;
    expect(readText()).toBe('0 s');

    act(() => {
      AppState.currentState = 'background';
      appStateListener?.('background');
    });
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      jest.advanceTimersByTime(3_400);
    });
    expect(readText()).toBe('0 s');

    act(() => {
      AppState.currentState = 'active';
      appStateListener?.('active');
    });
    expect(readText()).toBe('3 s');

    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(readText()).toBe('4 s');
  });

  it('returns undefined and schedules no timers when stopped or missing a valid startedAt', () => {
    act(() => {
      renderer = create(<ElapsedProbe startedAt={10_000} isRunning={false} />);
    });
    expect(renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children).toBe('');
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      renderer!.update(<ElapsedProbe startedAt={undefined} isRunning />);
    });
    expect(renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children).toBe('');
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      renderer!.update(<ElapsedProbe startedAt={Number.NaN} isRunning />);
    });
    expect(renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children).toBe('');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps one elapsed counter in the process header through tool progress and approval', () => {
    const reading: ToolMessagePart = {
      type: 'dynamic-tool',
      toolName: 'read_file',
      toolCallId: 'call-1',
      input: { path: 'workspace/package.json' },
      state: 'input-available',
    };
    const draw = (part: ToolMessagePart, status: MessageListItem['status'] = 'pending') => (
      <ProcessGroupPart
        citationText={new Map()}
        items={[{ index: 0, key: part.toolCallId, part }]}
        message={{
          id: 'reply',
          role: 'assistant',
          status,
          createdAt: new Date(10_000).toISOString(),
          data: { parts: [part] },
        }}
        messageParts={[part]}
        renderMode="markdown"
      />
    );

    act(() => {
      renderer = create(draw({ ...reading, state: 'input-streaming' }));
    });
    const readRenderedText = (node: ReactTestInstance | string): string =>
      typeof node === 'string' ? node : node.children.map(readRenderedText).join('');
    const read = (testID: string) => readRenderedText(renderer!.root.findByProps({ testID }));

    expect(read('tool-group-title')).toBe('chat.toolActivity.readProjectConfig');
    expect(read('tool-group-status')).toBe('chat.tool.preparingInput');
    expect(read('process-elapsed')).toBe('0 s');
    const initialRenderCount = toolGroupRenderCount;

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(read('process-elapsed')).toBe('1 s');
    expect(toolGroupRenderCount).toBe(initialRenderCount);

    mockOcrState = {
      status: 'recognizing',
      kind: 'pdf',
      completedPages: 1,
      totalPages: 4,
    };
    act(() => {
      renderer!.update(draw(reading));
    });
    expect(read('tool-group-status')).toBe('chat.builtinTool.file.recognizing');
    act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(read('process-elapsed')).toBe('3 s');

    mockOcrState = undefined;
    act(() => {
      renderer!.update(
        draw({ ...reading, state: 'approval-requested', approval: { id: 'approval-1' } }),
      );
    });
    expect(read('tool-group-status')).toBe('chat.toolGroup.approvalCount:1');
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(read('process-elapsed')).toBe('4 s');

    act(() => {
      renderer!.update(draw({ ...reading, state: 'output-available', output: {} }, 'success'));
    });
    expect(renderer!.root.findAllByProps({ testID: 'process-elapsed' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: 'tool-group-status' })).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clamps future startedAt timestamps, handles non-active mount, and updates on startedAt change', () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });

    AppState.currentState = 'background';
    act(() => {
      renderer = create(<ElapsedProbe startedAt={11_400} isRunning />);
    });
    const readText = () => renderer!.root.findByProps({ testID: 'elapsed-label' }).props.children;
    expect(readText()).toBe('0 s');
    expect(jest.getTimerCount()).toBe(0);

    act(() => {
      AppState.currentState = 'active';
      appStateListener?.('active');
    });
    expect(readText()).toBe('0 s');

    act(() => {
      jest.advanceTimersByTime(1_400);
    });
    expect(readText()).toBe('0 s');

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(readText()).toBe('1 s');

    act(() => {
      renderer!.update(<ElapsedProbe startedAt={9_000} isRunning />);
    });
    expect(readText()).toBe('3 s');
  });
});
