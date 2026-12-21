import { createRef, type Ref, useImperativeHandle } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TranscriptSnapshot } from '@/frontend/appShell/conversation';
import type { useDocumentExport } from '@/frontend/appShell/sharing';
import type { AgentMessageView } from '@/shared/contracts/agent';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { ChatShareTarget } from '../chatShareTarget';
import { useShareChat } from '../useShareChat';

const mockOpen = jest.fn(
  async (_input: Parameters<ReturnType<typeof useDocumentExport>['open']>[0]) => 'closed' as const,
);
const mockPrepare = jest.fn<Promise<TranscriptSnapshot>, [readonly string[], AbortSignal]>();
const target: ChatShareTarget = {
  ref: { source: { kind: 'local' }, sessionId: 'session' },
  prepareSelection: mockPrepare,
  readSelectableIds: async () => [],
};

jest.mock('@/frontend/appShell/sharing', () => ({
  useDocumentExport: () => ({ open: mockOpen }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

type ShareChat = ReturnType<typeof useShareChat>;
function Probe({
  ref,
  shareTarget = target,
}: {
  ref: Ref<ShareChat>;
  shareTarget?: ChatShareTarget;
}) {
  const share = useShareChat(shareTarget);
  useImperativeHandle(ref, () => share, [share]);
  return null;
}

function message(id: string, role: 'user' | 'assistant'): AgentMessageView {
  return {
    id,
    role,
    sessionId: 'session',
    turnId: 'turn',
    status: 'success',
    parts: [{ id: `${id}-text`, type: 'text', text: id, state: 'done' }],
    createdAt: '2026-09-14T00:00:00.000Z',
    updatedAt: '2026-09-14T00:00:00.000Z',
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
  };
}

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  mockOpen.mockClear();
  mockPrepare.mockReset().mockImplementation(async (ids) => ({
    title: 'Conversation',
    assistantName: 'Assistant',
    assistantAvatar: { kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' },
    messages: [message('question', 'user'), message('answer', 'assistant')].filter((message) =>
      ids.includes(message.id),
    ),
  }));
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('a local share renders readable interactive content in the export document', async () => {
  const ref = createRef<ShareChat>();
  const answer = message('answer', 'assistant');
  answer.parts = [
    {
      id: 'text',
      type: 'text',
      text: '~~~openui-lang\nroot = Card("",[Metric("Nightly rate",90)])\n~~~',
      state: 'done',
    },
  ];
  mockPrepare.mockResolvedValueOnce({ messages: [answer] });
  await act(async () => {
    renderer = create(<Probe ref={ref} />);
  });
  await act(async () => ref.current!.shareChat(['answer']));
  const input = JSON.stringify(mockOpen.mock.calls[0][0].input);
  expect(input).toContain('Nightly rate · 90');
  expect(input).not.toContain('openui-lang');
});

test('multiple selected messages open one image preview in chronological order with every format available', async () => {
  const ref = createRef<ShareChat>();
  await act(async () => {
    renderer = create(<Probe ref={ref} />);
  });
  await act(async () => ref.current!.shareChat(['answer', 'question']));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith(
    expect.objectContaining({
      initialFormat: 'image',
      allowedFormats: ['image', 'html', 'markdown'],
      input: {
        kind: 'document',
        document: expect.objectContaining({
          header: expect.objectContaining({
            avatar: { kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' },
          }),
          sections: [
            expect.objectContaining({ id: 'question' }),
            expect.objectContaining({
              id: 'answer',
              avatar: { kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' },
            }),
          ],
        }),
      },
    }),
  );
});

test.each([{ ids: ['answer'] }, { ids: ['answer', 'answer'] }])(
  'one distinct selected message retains image sharing ($ids)',
  async ({ ids }) => {
    const ref = createRef<ShareChat>();
    await act(async () => {
      renderer = create(<Probe ref={ref} />);
    });
    await act(async () => ref.current!.shareChat(ids));
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        initialFormat: 'image',
        allowedFormats: ['image', 'html', 'markdown'],
      }),
    );
  },
);

test('the normal share flow retains expanded translations for every format and always excludes thinking', async () => {
  const answer = message('answer', 'assistant');
  answer.parts.unshift({ id: 'thought', type: 'reasoning', text: 'Thought', state: 'done' });
  mockPrepare.mockResolvedValueOnce({ messages: [answer] });
  const shareTarget: ChatShareTarget = {
    ...target,
    translations: {
      answer: { sourceHash: sha256HexOfText('answer'), language: 'zh-CN', content: '译文' },
    },
  };
  const ref = createRef<ShareChat>();
  await act(async () => {
    renderer = create(<Probe ref={ref} shareTarget={shareTarget} />);
  });
  await act(async () => ref.current!.shareChat(['answer']));
  const request = mockOpen.mock.calls[0][0];
  expect(request.allowedFormats).toEqual(['image', 'html', 'markdown']);
  expect(JSON.stringify(request.input)).toContain('译文');
  expect(JSON.stringify(request.input)).not.toContain('Thought');
  expect(request).not.toHaveProperty('option');
});

test('does not open the export after preparation was cancelled', async () => {
  let finish!: (value: TranscriptSnapshot) => void;
  mockPrepare.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const ref = createRef<ShareChat>();
  await act(async () => {
    renderer = create(<Probe ref={ref} />);
  });
  await act(async () => ref.current!.shareChat(['answer']));
  act(() => ref.current!.cancelShare());
  await act(async () => finish({ messages: [message('answer', 'assistant')] }));
  expect(mockOpen).not.toHaveBeenCalled();
  expect(ref.current!.isSharing).toBe(false);
});

test('switching target aborts old share without letting stale settlement clear new isSharing', async () => {
  let finishFirst!: (value: TranscriptSnapshot) => void;
  let finishSecond!: (value: TranscriptSnapshot) => void;
  let firstSignal!: AbortSignal;
  mockPrepare
    .mockImplementationOnce((_ids, signal) => {
      firstSignal = signal;
      return new Promise((resolve) => {
        finishFirst = resolve;
      });
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSecond = resolve;
        }),
    );

  const nextTarget: ChatShareTarget = {
    ...target,
    ref: { source: { kind: 'local' }, sessionId: 'session-2' },
  };
  const ref = createRef<ShareChat>();
  await act(async () => {
    renderer = create(<Probe ref={ref} />);
  });
  act(() => ref.current!.shareChat(['answer']));
  expect(ref.current!.isSharing).toBe(true);

  act(() => renderer!.update(<Probe ref={ref} shareTarget={nextTarget} />));
  expect(firstSignal.aborted).toBe(true);
  expect(ref.current!.isSharing).toBe(false);

  act(() => ref.current!.shareChat(['question']));
  expect(ref.current!.isSharing).toBe(true);

  await act(async () => finishFirst({ messages: [message('answer', 'assistant')] }));
  expect(mockOpen).not.toHaveBeenCalled();
  expect(ref.current!.isSharing).toBe(true);

  await act(async () => finishSecond({ messages: [message('question', 'user')] }));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(ref.current!.isSharing).toBe(false);
});

test('backgrounding cancels preparing shares but keeps presenting shares open', async () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  const subscribeSpy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      appStateListener = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
  try {
    let finishPrepare!: (value: TranscriptSnapshot) => void;
    let finishModal!: (value: 'closed') => void;
    let prepareSignal!: AbortSignal;
    mockPrepare.mockImplementationOnce((_ids, signal) => {
      prepareSignal = signal;
      return new Promise((resolve) => {
        finishPrepare = resolve;
      });
    });
    mockOpen.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishModal = resolve;
        }),
    );

    const ref = createRef<ShareChat>();
    await act(async () => {
      renderer = create(<Probe ref={ref} />);
    });

    act(() => ref.current!.shareChat(['answer']));
    expect(ref.current!.isSharing).toBe(true);
    act(() => appStateListener?.('background'));
    expect(prepareSignal.aborted).toBe(true);
    expect(ref.current!.isSharing).toBe(false);

    mockPrepare.mockResolvedValueOnce({ messages: [message('answer', 'assistant')] });
    await act(async () => ref.current!.shareChat(['answer']));
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(ref.current!.isSharing).toBe(true);

    act(() => appStateListener?.('background'));
    act(() => ref.current!.cancelShare());
    expect(ref.current!.isSharing).toBe(true);

    await act(async () => finishModal('closed'));
    expect(ref.current!.isSharing).toBe(false);
    void finishPrepare;
  } finally {
    subscribeSpy.mockRestore();
  }
});
