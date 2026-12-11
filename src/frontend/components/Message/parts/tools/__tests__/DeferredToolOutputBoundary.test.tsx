import { MessagePart } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DeferredToolOutputBoundary } from '../DeferredToolOutputBoundary';
import type { ToolMessagePart } from '../toolPartState';

const mockReadToolOutput = jest.fn();
const mockUseBackendModule = jest.fn(() => ({ readToolOutput: mockReadToolOutput }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockUseBackendModule(),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    ContentState: {
      Loading: () => React.createElement('LoadingState'),
      Error: (props: object) => React.createElement('ErrorState', props),
    },
    MessagePart: {
      Tool: ({ children }: { children: ReactNode }) => {
        const [open, setOpen] = React.useState(false);
        return React.createElement(
          'ToolSheet',
          { onPress: () => setOpen(true) },
          open ? children : null,
        );
      },
    },
  };
});

const part: ToolMessagePart = {
  type: 'dynamic-tool',
  state: 'output-available',
  toolName: 'report',
  toolCallId: 'call',
  input: {},
  output: { status: 'ok' },
};
const lookup = { sessionId: 'session', messageId: 'message', toolCallId: 'call', partId: 'part' };
const deferred = { ...part, deferredToolResult: { ...lookup, byteLength: 40_000 } };

describe('DeferredToolOutputBoundary', () => {
  let renderer: ReactTestRenderer;
  let client: QueryClient;

  beforeEach(() => {
    jest.useFakeTimers();
    mockReadToolOutput.mockReset();
    mockUseBackendModule.mockClear();
    client = new QueryClient();
  });

  afterEach(() => {
    act(() => renderer.unmount());
    client.clear();
    jest.useRealTimers();
  });

  const flush = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(20);
    });

  test('renders inline output immediately without a backend or query provider', () => {
    const children = jest.fn(() => null);
    act(() => {
      renderer = create(
        <DeferredToolOutputBoundary part={part}>{children}</DeferredToolOutputBoundary>,
      );
    });
    expect(children).toHaveBeenCalledWith(part);
    expect(mockUseBackendModule).not.toHaveBeenCalled();
  });

  test('fetches only on expansion, then retries and renders the full output', async () => {
    let failRequest!: (error: Error) => void;
    const rawOutput = { value: { stdout: 'complete stdout', status: 'ok' }, artifacts: [] };
    const children = jest.fn(() => null);
    mockReadToolOutput
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failRequest = reject;
          }),
      )
      .mockResolvedValueOnce({ output: rawOutput });

    act(() => {
      renderer = create(
        <QueryClientProvider client={client}>
          <MessagePart.Tool state="complete" title="Report">
            <DeferredToolOutputBoundary part={deferred} sessionId="fallback">
              {children}
            </DeferredToolOutputBoundary>
          </MessagePart.Tool>
        </QueryClientProvider>,
      );
    });
    expect(mockUseBackendModule).not.toHaveBeenCalled();
    expect(mockReadToolOutput).not.toHaveBeenCalled();
    expect(children).not.toHaveBeenCalled();

    act(() => renderer.root.findByType('ToolSheet' as never).props.onPress());
    expect(mockReadToolOutput).toHaveBeenCalledTimes(1);
    expect(mockReadToolOutput).toHaveBeenCalledWith(lookup);
    expect(renderer.root.findAllByType('LoadingState' as never)).toHaveLength(1);

    failRequest(new Error('read failed'));
    await flush();
    const error = renderer.root.findByType('ErrorState' as never);
    expect(error.props.title).toBe('chat.tool.callError');
    expect(error.props.primaryAction.children).toBe('common.retry');
    expect(mockReadToolOutput).toHaveBeenCalledTimes(1);

    act(() => error.props.primaryAction.onPress());
    await flush();
    expect(mockReadToolOutput).toHaveBeenCalledTimes(2);
    expect(mockReadToolOutput).toHaveBeenLastCalledWith(lookup);
    expect(children).toHaveBeenLastCalledWith({
      ...part,
      output: rawOutput.value,
      deferredToolResult: undefined,
    });
    expect(renderer.root.findAllByType('ErrorState' as never)).toHaveLength(0);
  });
});
