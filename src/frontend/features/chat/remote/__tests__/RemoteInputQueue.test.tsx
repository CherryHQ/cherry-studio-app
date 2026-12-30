import type { PropsWithChildren, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RemoteFollowupActions } from '@/frontend/appShell/conversation/remote';
import type { RemoteFollowupItem, RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

import { RemoteInputQueue } from '../RemoteInputQueue';

const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockRefetch = jest.fn();
let mockFollowupState: {
  items: RemoteFollowupItem[];
  canSteer?: boolean;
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
      onPress,
      testID,
      disabled,
    }: PropsWithChildren<{ onPress?: () => void; testID?: string; disabled?: boolean }>) =>
      createElement('Button', { onPress, testID, disabled }, children),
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
    edit: {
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
    setPaused: {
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
});
