import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RealtimeVoiceLiveMessages } from '../../../voice/RealtimeVoiceLiveMessages';
import { ChatTranscript } from '../ChatTranscript';
import type { ChatTurnNavigator } from '../chatTurns';

let mockHeaderHeight = 0;
let mockSpeechPlaybackInset = 0;
let mockIsSelecting = false;
let mockCoverVisible = false;
let mockComposerPresented = false;
const mockList = jest.fn(
  (_props: { contentTopInset: number; footer?: React.ReactElement }) => null,
);
const mockEdgeScrims = jest.fn(
  (_props: { bottomAccessoryHeight?: unknown; contentTopInset: number; statusBarInset: number }) =>
    null,
);
const mockTurnDirectory = jest.fn(
  (_props: { navigator: ChatTurnNavigator; scrollProgress: unknown; turnCount?: number }) => null,
);

jest.mock('../../../voice/RealtimeVoiceLiveMessages', () => ({
  RealtimeVoiceLiveMessages: () => null,
}));

jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => mockHeaderHeight }));

jest.mock('react-native-reanimated', () => ({
  useDerivedValue: (read: () => unknown) => ({ get: read }),
  useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: jest.fn(), value: initial }),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useComposerExpansion: () =>
    mockComposerPresented ? { meta: {}, state: { isPresented: true } } : null,
}));

jest.mock('../../../share/ChatShareDragSelection', () => ({
  ChatShareDragSelection: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../../../share/chatShareSelection', () => ({
  ...jest.requireActual('../../../share/chatShareSelection'),
  useIsChatShareSelecting: () => mockIsSelecting,
}));

jest.mock('../components/ChatArtifactsDrawer', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return { ChatArtifactsDrawer: () => React.createElement(View, { testID: 'artifacts-drawer' }) };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));

jest.mock('@/frontend/appShell/navigation', () => ({
  resolveHeaderContentInset: (headerHeight: number) => headerHeight,
}));

jest.mock('@/frontend/appShell/header', () => ({ mainHeaderRowHeight: 56 }));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => mockSpeechPlaybackInset,
}));

jest.mock('@/frontend/components/Composer', () => ({
  useOptionalComposerPresentationSignals: () => null,
}));

jest.mock('@/frontend/components/Message', () => ({
  MessageList: (props: { contentTopInset: number }) => mockList(props),
}));

jest.mock('../components/ChatTurnDirectory', () => ({
  ChatTurnDirectory: (props: Parameters<typeof mockTurnDirectory>[0]) => mockTurnDirectory(props),
  MAX_TRIGGER_TICKS: 7,
}));

jest.mock('../components/ChatInitialRenderCover', () => ({ ChatInitialRenderCover: () => null }));

jest.mock('../components/ChatOlderMessagesIndicator', () => ({
  ChatOlderMessagesIndicator: () => null,
}));

jest.mock('../components/ChatTranscriptEdgeScrims', () => ({
  ChatTranscriptEdgeScrims: (props: Parameters<typeof mockEdgeScrims>[0]) => mockEdgeScrims(props),
}));

jest.mock('../components/ChatHistoryErrorBanner', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatHistoryErrorBanner: (props: {
      title: string;
      isRetrying?: boolean;
      onRetry?: () => void;
    }) => React.createElement(View, { testID: 'history-error-banner', ...props }),
  };
});

jest.mock('../hooks/useMessageListInitialRenderGate', () => ({
  useMessageListInitialRenderGate: () => ({
    isCoverVisible: mockCoverVisible,
    markListLoaded: jest.fn(),
  }),
}));

describe('ChatTranscript', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockHeaderHeight = 0;
    mockSpeechPlaybackInset = 0;
    mockIsSelecting = false;
    mockCoverVisible = false;
    mockComposerPresented = false;
    mockList.mockClear();
    mockEdgeScrims.mockClear();
    mockTurnDirectory.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('mounts the call transcript in the current local message list footer', () => {
    act(() => {
      renderer = create(transcript({ realtimeSessionId: 's1' }));
    });
    const footer = mockList.mock.lastCall?.[0].footer;
    expect(footer?.type).toBe(RealtimeVoiceLiveMessages);
    expect(footer?.props).toMatchObject({ sessionId: 's1' });

    act(() => renderer!.update(transcript({ realtimeSessionId: 's1', hasNewerMessages: true })));
    expect(mockList.mock.lastCall?.[0].footer).toBeUndefined();
    act(() => renderer!.update(transcript()));
    expect(mockList.mock.lastCall?.[0].footer).toBeUndefined();
  });

  test('mounts the resource drawer only for a session with an unobstructed transcript', () => {
    const drawer = () =>
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'artifacts-drawer',
      );
    act(() => {
      renderer = create(transcript());
    });
    expect(drawer()).toHaveLength(0);

    const element = () => transcript({ artifactsSessionId: 's1' });
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(1);

    mockIsSelecting = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockIsSelecting = false;
    mockCoverVisible = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockCoverVisible = false;
    mockComposerPresented = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockComposerPresented = false;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(1);
  });

  test('keeps the transcript under the header while a layer hides it', () => {
    mockHeaderHeight = 116;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(116);

    mockHeaderHeight = 0;
    act(() => renderer!.update(transcript()));
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(116);

    mockHeaderHeight = 100;
    act(() => renderer!.update(transcript()));
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(100);
  });

  test('adds speech playback capsule inset onto contentTopInset when visible', () => {
    mockHeaderHeight = 96;
    mockSpeechPlaybackInset = 64;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(160);
  });

  test('hides turn directory for fewer than two turns and shows it once two user turns exist', () => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };

    act(() => {
      renderer = create(
        transcript({
          messages: [],
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        transcript({
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'a1', role: 'assistant', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        transcript({
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'a1', role: 'assistant', status: 'success', data: { parts: [] } },
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).toHaveBeenCalledWith(
      expect.objectContaining({
        navigator: turnNavigator,
        scrollProgress: expect.objectContaining({ value: 1 }),
        turnCount: 2,
      }),
    );
  });

  test('renders top and bottom edge scrims only on default surface when composer is not presented', () => {
    mockHeaderHeight = 104;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockEdgeScrims).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contentTopInset: 104,
        statusBarInset: 0,
      }),
    );

    mockEdgeScrims.mockClear();
    act(() => renderer!.update(transcript({ surface: 'sheet' })));
    expect(mockEdgeScrims).not.toHaveBeenCalled();

    mockComposerPresented = true;
    act(() => renderer!.update(transcript({ surface: 'default' })));
    expect(mockEdgeScrims).not.toHaveBeenCalled();
  });

  test.each([
    { hasOlderMessages: true, hasNewerMessages: false },
    { hasOlderMessages: false, hasNewerMessages: true },
  ])('uses seven ticks for a partial message window (%j)', (pagination) => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };
    act(() => {
      renderer = create(
        transcript({
          ...pagination,
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
          ],
          turnNavigator,
        }),
      );
    });

    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(7);
  });

  test('combines hidden loaded user turns with visible user turns when older pages are absent', () => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };

    act(() => {
      renderer = create(
        transcript({
          hasOlderMessages: false,
          hiddenUserTurnCount: 1,
          messages: [{ id: 'u2', role: 'user', status: 'success', data: { parts: [] } }] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(2);

    act(() => {
      renderer!.update(
        transcript({
          hasOlderMessages: false,
          hiddenUserTurnCount: 1,
          messages: [
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'u3', role: 'user', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(3);
  });

  test('renders history error banner below the header inset only when unobstructed and not loading', () => {
    const banners = () =>
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'history-error-banner',
      );
    const onRetryHistory = jest.fn();
    mockHeaderHeight = 84;
    const renderBanner = (overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) =>
      transcript({
        historyErrorTitle: 'Failed to load history',
        isRetryingHistory: true,
        onRetryHistory,
        ...overrides,
      });

    act(() => {
      renderer = create(renderBanner());
    });
    expect(banners()).toHaveLength(1);
    expect(banners()[0].props).toMatchObject({
      title: 'Failed to load history',
      isRetrying: true,
      onRetry: onRetryHistory,
    });
    const wrappers = renderer!.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        node.props.pointerEvents === 'box-none' &&
        node.props.style?.top === 84,
    );
    expect(wrappers).toHaveLength(1);
    expect(
      wrappers[0].findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'history-error-banner',
      ),
    ).toHaveLength(1);

    mockIsSelecting = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockIsSelecting = false;
    mockCoverVisible = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockCoverVisible = false;
    mockComposerPresented = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockComposerPresented = false;
    act(() => renderer!.update(renderBanner({ isLoadingMore: true })));
    expect(banners()).toHaveLength(0);

    act(() => renderer!.update(renderBanner({ isLoadingMore: false })));
    expect(banners()).toHaveLength(1);
  });
});

function transcript(overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) {
  return (
    <ChatTranscript
      contentBottomInset={0}
      dataKey="s1"
      isLoadingMore={false}
      keyboardOffset={0}
      messages={[]}
      renderMessage={() => null}
      requiresInitialLayout={false}
      {...overrides}
    />
  );
}
