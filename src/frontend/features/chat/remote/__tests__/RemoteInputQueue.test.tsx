import type { PropsWithChildren, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RemoteFollowupActions } from '@/frontend/appShell/conversation/remote';
import type { RemoteFollowupItem, RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

import { RemoteInputQueue } from '../RemoteInputQueue';

const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockRefetch = jest.fn();
const mockFetchNextPage = jest.fn();
let mockFollowupState: {
  items: RemoteFollowupItem[];
  canSteer?: boolean;
  fetchNextPage?: jest.Mock;
  hasNextPage?: boolean;
  isCompleteSnapshot?: boolean;
  isError?: boolean;
  isFetchNextPageError?: boolean;
  isFetching?: boolean;
  isLoadMoreError?: boolean;
  isLoading?: boolean;
  isPlaceholderData?: boolean;
  isRefetchError?: boolean;
  isRefreshError?: boolean;
  refetch: jest.Mock;
};

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/appShell/conversation/remote', () => ({
  useRemoteFollowups: () => mockFollowupState,
}));

jest.mock('@cherrystudio/ui/layout', () => {
  const { createElement } = require('react');
  return {
    ContentStack: ({ children }: PropsWithChildren) =>
      createElement('ContentStack', null, children),
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = require('react');
  return {
    useAlert: () => ({ alert: { confirm: mockAlertConfirm } }),
    useToast: () => ({ toast: { show: mockToastShow } }),
    Button: ({
      children,
      loading,
      onPress,
      testID,
      disabled,
    }: PropsWithChildren<{
      loading?: boolean;
      onPress?: () => void;
      testID?: string;
      disabled?: boolean;
    }>) => createElement('Button', { onPress, testID, disabled, loading }, children),
    ContentState: {
      Error: (props: Record<string, unknown>) => createElement('ContentStateError', props),
      Loading: (props: Record<string, unknown>) => createElement('ContentStateLoading', props),
    },
    Typography: {
      Body: ({ children }: PropsWithChildren) => createElement('Body', null, children),
      Description: ({ children }: PropsWithChildren) =>
        createElement('Description', null, children),
    },
    BottomSheet: ({
      children,
      footer,
      open,
      testID,
    }: PropsWithChildren<{ footer?: ReactNode; open?: boolean; testID?: string }>) =>
      open ? createElement('BottomSheet', { testID }, children, footer) : null,
    InputQueue: Object.assign(
      ({ children, testID, title }: PropsWithChildren<{ testID?: string; title?: string }>) =>
        createElement('InputQueue', { testID, title }, children),
      {
        Item: (props: Record<string, unknown>) => createElement('InputQueueItem', props),
        Preview: ({ children }: PropsWithChildren) =>
          createElement('InputQueuePreview', null, children),
      },
    ),
  };
});

function makeActions(): RemoteFollowupActions {
  const enabled = { state: 'enabled' as const };
  return {
    enqueue: {
      availability: enabled,
      execute: jest.fn(async () => ({ state: 'applied' as const, value: undefined })),
    },
    steer: {
      availability: enabled,
      execute: jest.fn(async () => ({ state: 'applied' as const, value: undefined })),
    },
    reorder: {
      availability: enabled,
      execute: jest.fn(async () => ({ state: 'applied' as const, value: undefined })),
    },
    withdraw: {
      availability: enabled,
      execute: jest.fn(async () => ({ state: 'applied' as const, value: undefined })),
    },
  };
}

const baseSummary: RemoteFollowupSummary = {
  revision: '3',
  count: 2,
  paused: false,
  persistence: 'durable',
  canPause: true,
  canSteer: true,
};

describe('RemoteInputQueue', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFollowupState = {
      items: [
        {
          followupId: 'f-text',
          revision: '1',
          text: 'Follow up with tests',
          attachments: [],
          state: 'queued',
        },
        {
          followupId: 'f-att',
          revision: '2',
          text: 'Check screenshot',
          attachments: [
            {
              attachmentId: 'att-1',
              filename: 'screen.png',
              mediaType: 'image/png',
            },
          ],
          state: 'queued',
        },
      ],
      canSteer: true,
      refetch: mockRefetch,
    };
  });

  afterEach(() => {
    if (renderer) act(() => renderer.unmount());
  });

  it('steers from row action and allows take-back only when item has no attachments', async () => {
    const actions = makeActions();
    const onTakeBack = jest.fn();

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          onTakeBack={onTakeBack}
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });

    const items = renderer.root.findAllByType('InputQueueItem' as never);
    expect(items).toHaveLength(2);

    // Clicking submit on a row steers when canSteer is true
    await act(async () => {
      items[0]!.props.submit.onPress();
    });
    expect(actions.steer.execute).toHaveBeenCalledWith({
      followupId: 'f-text',
      expectedRevision: '1',
      expectedExecutionId: 'exec-1',
    });

    // Opening preview for text-only item offers Take back -> withdraws and restores text
    act(() => {
      items[0]!.props.preview.onPress();
    });
    const takeBackBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
    );
    await act(async () => {
      takeBackBtn.props.onPress();
    });
    expect(actions.withdraw.execute).toHaveBeenCalledWith({
      followupId: 'f-text',
      expectedRevision: '1',
    });
    expect(onTakeBack).toHaveBeenCalledWith('Follow up with tests');

    // Opening preview for an item WITH attachments must NOT expose text-only Take back (prevents attachment loss)
    act(() => {
      items[1]!.props.preview.onPress();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
      ),
    ).toHaveLength(0);
    expect(
      renderer.root.findAll(
        (node) => node.type === 'Button' && node.props.testID === 'remote-queue-preview-steer',
      ),
    ).toHaveLength(1);
    expect(
      renderer.root.findAll(
        (node) => node.type === 'Button' && node.props.testID === 'remote-queue-detail-remove',
      ),
    ).toHaveLength(1);
  });

  it('promotes non-first items to top when steering is unsupported', async () => {
    mockFollowupState.canSteer = false;
    const actions = makeActions();

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          sessionId="sess-1"
          summary={{ ...baseSummary, canSteer: false }}
        />,
      );
    });

    const items = renderer.root.findAllByType('InputQueueItem' as never);
    expect(items[0]!.props.submit).toBeUndefined();
    expect(items[1]!.props.submit.label).toBe('common.moveToTop');
    await act(async () => {
      items[1]!.props.submit.onPress();
    });
    expect(actions.reorder.execute).toHaveBeenCalledWith({
      expectedOrder: ['f-text', 'f-att'],
      order: ['f-att', 'f-text'],
    });
  });

  it('asks for confirmation before replacing an existing composer draft on take-back', async () => {
    const actions = makeActions();
    const onTakeBack = jest.fn();

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          hasComposerDraft={() => true}
          onTakeBack={onTakeBack}
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });

    const items = renderer.root.findAllByType('InputQueueItem' as never);
    act(() => {
      items[0]!.props.preview.onPress();
    });
    const takeBackBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
    );
    await act(async () => {
      takeBackBtn.props.onPress();
    });

    expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
    expect(mockAlertConfirm.mock.calls[0][0]).toMatchObject({
      title: 'chat.queue.draftConflict',
      confirmLabel: 'chat.queue.replaceDraft',
      cancelLabel: 'chat.queue.cancelTakeBack',
      role: 'destructive',
    });
    expect(actions.withdraw.execute).not.toHaveBeenCalled();

    await act(async () => {
      mockAlertConfirm.mock.calls[0][0].onConfirm();
    });
    expect(actions.withdraw.execute).toHaveBeenCalledWith({
      followupId: 'f-text',
      expectedRevision: '1',
    });
    expect(onTakeBack).toHaveBeenCalledWith('Follow up with tests');
  });

  it('aborts take-back restoration with draftChanged toast when composer draft changes during withdraw', async () => {
    const withdrawDeferred = Promise.withResolvers<{ state: 'applied'; value: undefined }>();
    const actions = makeActions();
    actions.withdraw.execute = jest.fn(() => withdrawDeferred.promise);
    const onTakeBack = jest.fn();
    let draft = '';
    const attachments: unknown[] = [];

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          getComposerSnapshot={() => ({ draft, attachments, isSubmitting: false })}
          onTakeBack={onTakeBack}
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });

    act(() => {
      renderer.root.findAllByType('InputQueueItem' as never)[0]!.props.preview.onPress();
    });
    const takeBackBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
    );
    act(() => {
      takeBackBtn.props.onPress();
    });
    draft = 'User started typing something else';

    await act(async () => {
      withdrawDeferred.resolve({ state: 'applied', value: undefined });
      await Promise.resolve();
    });

    expect(onTakeBack).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.queue.draftChanged',
      variant: 'danger',
    });

    // Preview sheet stays open with the withdrawn message even after refetch removes it from items.
    mockFollowupState = { ...mockFollowupState, items: [mockFollowupState.items[1]!] };
    act(() => {
      renderer.update(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          getComposerSnapshot={() => ({ draft, attachments, isSubmitting: false })}
          onTakeBack={onTakeBack}
          sessionId="sess-1"
          summary={{ ...baseSummary, count: 1, revision: '4' }}
        />,
      );
    });
    const retryTakeBackBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
    );
    await act(async () => {
      retryTakeBackBtn.props.onPress();
    });
    expect(mockAlertConfirm).toHaveBeenCalledTimes(1);
    await act(async () => {
      mockAlertConfirm.mock.calls[0][0].onConfirm();
    });
    // Retrying take-back restores locally without re-withdrawing on Desktop.
    expect(actions.withdraw.execute).toHaveBeenCalledTimes(1);
    expect(onTakeBack).toHaveBeenCalledWith('Follow up with tests');
  });

  it('renders loading state when queue items have not loaded yet', () => {
    const actions = makeActions();
    mockFollowupState = {
      items: [],
      canSteer: true,
      fetchNextPage: mockFetchNextPage,
      isLoading: true,
      isError: false,
      refetch: mockRefetch,
    };

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });
    expect(renderer.root.findAllByType('ContentStateLoading' as never)).toHaveLength(1);
  });

  it('renders retry error state when initial queue load fails', () => {
    const actions = makeActions();
    mockFollowupState = {
      items: [],
      canSteer: true,
      fetchNextPage: mockFetchNextPage,
      isLoading: false,
      isError: true,
      refetch: mockRefetch,
    };

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });
    const errorNode = renderer.root.findByType('ContentStateError' as never);
    errorNode.props.primaryAction.onPress();
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('keeps server count, disables move-to-top, and offers next-page retry when a subsequent page fails', () => {
    const actions = makeActions();
    const loadedItems = [...mockFollowupState.items];
    mockFollowupState = {
      items: loadedItems,
      canSteer: false,
      fetchNextPage: mockFetchNextPage,
      hasNextPage: true,
      isCompleteSnapshot: false,
      isError: true,
      isFetchNextPageError: true,
      isLoadMoreError: true,
      isLoading: false,
      refetch: mockRefetch,
    };

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          sessionId="sess-1"
          summary={{ ...baseSummary, count: 5, canSteer: false }}
        />,
      );
    });

    const queue = renderer.root.findByType('InputQueue' as never);
    expect(queue.props.title).toBe('chat.queue.title (5)');
    const rows = renderer.root.findAllByType('InputQueueItem' as never);
    expect(rows[1]!.props.submit).toBeUndefined();

    const loadMoreError = renderer.root.findByType('ContentStateError' as never);
    loadMoreError.props.primaryAction.onPress();
    expect(mockFetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  });

  it('blocks move-to-top on stale placeholder data, uses refetch for refresh errors, and respects session-level busy locks', () => {
    const actions = makeActions();
    actions.withdraw.availability = { state: 'disabled', reason: 'busy' };
    const loadedItems = [...mockFollowupState.items];
    mockFollowupState = {
      items: loadedItems,
      canSteer: false,
      fetchNextPage: mockFetchNextPage,
      hasNextPage: false,
      isCompleteSnapshot: false,
      isError: true,
      isPlaceholderData: true,
      isRefetchError: true,
      isRefreshError: true,
      isLoading: false,
      refetch: mockRefetch,
    };

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          sessionId="sess-1"
          summary={{ ...baseSummary, count: 5, canSteer: false }}
        />,
      );
    });

    expect(renderer.root.findByType('InputQueue' as never).props.title).toBe(
      'chat.queue.title (5)',
    );
    const rows = renderer.root.findAllByType('InputQueueItem' as never);
    expect(rows[0]!.props.disabled).toBe(true);
    expect(rows[1]!.props.disabled).toBe(true);
    expect(rows[1]!.props.submit).toBeUndefined();

    const refreshError = renderer.root.findByType('ContentStateError' as never);
    refreshError.props.primaryAction.onPress();
    expect(mockRefetch).toHaveBeenCalledTimes(1);
    expect(mockFetchNextPage).not.toHaveBeenCalled();
  });

  it('disables sibling rows during a session-scoped mutation and scopes preview loading to remove vs primary', async () => {
    const withdrawDeferred = Promise.withResolvers<{ state: 'applied'; value: undefined }>();
    const actions = makeActions();
    actions.withdraw.execute = jest.fn(() => withdrawDeferred.promise);

    act(() => {
      renderer = create(
        <RemoteInputQueue
          actions={actions}
          activeExecutionId="exec-1"
          onTakeBack={jest.fn()}
          sessionId="sess-1"
          summary={baseSummary}
        />,
      );
    });

    const items = renderer.root.findAllByType('InputQueueItem' as never);
    act(() => {
      items[0]!.props.preview.onPress();
    });
    const removeBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-detail-remove',
    );
    act(() => {
      removeBtn.props.onPress();
    });

    // Both rows reflect the session-wide lock while only the active row shows a spinner.
    const busyItems = renderer.root.findAllByType('InputQueueItem' as never);
    expect(busyItems[0]!.props.disabled).toBe(true);
    expect(busyItems[0]!.props.loading).toBe('remove');
    expect(busyItems[1]!.props.disabled).toBe(true);
    expect(busyItems[1]!.props.loading).toBeUndefined();

    // Preview sheet spins Remove, not Take back.
    const takeBackBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-take-back',
    );
    const activeRemoveBtn = renderer.root.find(
      (node) => node.type === 'Button' && node.props.testID === 'remote-queue-detail-remove',
    );
    expect(takeBackBtn.props.disabled).toBe(true);
    expect(takeBackBtn.props.loading).toBe(false);
    expect(activeRemoveBtn.props.disabled).toBe(true);
    expect(activeRemoveBtn.props.loading).toBe(true);

    await act(async () => {
      withdrawDeferred.resolve({ state: 'applied', value: undefined });
      await Promise.resolve();
    });
  });
});
