import { createRef, type ReactElement } from 'react';
import type { LayoutChangeEvent, MeasureInWindowOnSuccessCallback } from 'react-native';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  MessageListHandle,
  MessageListVisibleRowSnapshot,
} from '@/frontend/components/Message';

import { ChatShareDragSelection, useChatShareDragRow } from '../ChatShareDragSelection';
import {
  ChatShareSelectionActionsContext,
  ChatShareSelectionStateContext,
  ChatShareSelectionStoreContext,
  createChatShareSelectionStore,
} from '../chatShareSelection';

type PointerEvent = { absoluteX: number; absoluteY: number };
type Handler = (event: PointerEvent, success: boolean) => void;
type Handlers = Partial<
  Record<'onBegin' | 'onEnd' | 'onFinalize' | 'onStart' | 'onUpdate', Handler>
>;
let mockPan: Handlers;
let mockTap: Handlers;

jest.mock('react-native', () =>
  Object.defineProperty(Object.create(jest.requireActual('react-native')), 'View', {
    value: 'View',
  }),
);

jest.mock('react-native-gesture-handler', () => {
  const createGesture = (handlers: Handlers) => {
    const chain = {
      enabled: () => chain,
      maxPointers: () => chain,
      runOnJS: () => chain,
      onBegin(handler: Handler) {
        handlers.onBegin = handler;
        return this;
      },
      onEnd(handler: Handler) {
        handlers.onEnd = handler;
        return this;
      },
      onFinalize(handler: Handler) {
        handlers.onFinalize = handler;
        return this;
      },
      onStart(handler: Handler) {
        handlers.onStart = handler;
        return this;
      },
      onUpdate(handler: Handler) {
        handlers.onUpdate = handler;
        return this;
      },
    };
    return chain;
  };
  return {
    Gesture: {
      Pan: () => createGesture((mockPan = {})),
      Tap: () => createGesture((mockTap = {})),
      Race: jest.fn(),
    },
    GestureDetector: ({ children }: React.PropsWithChildren) => children,
  };
});

function Row({
  id,
  enabled,
  measureDirectly,
}: {
  id: string;
  enabled?: boolean;
  measureDirectly?: boolean;
}) {
  const dragRow = useChatShareDragRow(id, enabled ?? true, measureDirectly);
  return <View {...dragRow} testID={id} />;
}

const snapshotRows = [
  { id: 'a', top: 40, bottom: 110 },
  { id: 'b', top: 130, bottom: 200 },
  { id: 'c', top: 220, bottom: 290 },
  { id: 'disabled', top: 310, bottom: 380 },
];
const layoutEvent = (height: number): LayoutChangeEvent =>
  ({
    nativeEvent: { layout: { x: 0, y: 0, width: 320, height } },
  }) as LayoutChangeEvent;

describe('chat share drag selection', () => {
  let renderer: ReactTestRenderer | undefined;
  let store: ReturnType<typeof createChatShareSelectionStore>;
  let frames: Map<number, FrameRequestCallback>;
  let listRef: ReturnType<typeof createRef<MessageListHandle>>;
  let snapshot: MessageListVisibleRowSnapshot | null;
  let fallbackScrollOffset: number;
  let rowBTop: number;
  let rowBHeight: number;
  let viewportTop: number;
  let viewportHeight: number;

  const actions = {
    toggleMessage: jest.fn(),
    selectMessages: jest.fn(),
    toggleAll: jest.fn(),
    confirmSelection: jest.fn(),
    beginSelection: jest.fn(),
    cancelSelection: jest.fn(),
  };
  const beginInteraction = jest.fn();
  const endInteraction = jest.fn();
  const scrollBy = jest.fn();
  const getVisibleRowSnapshot = jest.fn(() => snapshot);
  const measureViewport = jest.fn((callback: MeasureInWindowOnSuccessCallback) =>
    callback(0, viewportTop, 320, viewportHeight),
  );
  const measureA = jest.fn((callback: MeasureInWindowOnSuccessCallback) =>
    callback(0, 120, 320, 70),
  );
  const measureB = jest.fn((callback: MeasureInWindowOnSuccessCallback) =>
    callback(0, rowBTop, 320, rowBHeight),
  );
  const measureC = jest.fn((callback: MeasureInWindowOnSuccessCallback) =>
    callback(0, 300, 320, 70),
  );
  const measures = { a: measureA, b: measureB, c: measureC };

  const render = ({
    showB = true,
    measureBDirectly = false,
    topInset = 0,
    bottomInset = 0,
    blocked = false,
  } = {}) => {
    const tree = (
      <ChatShareSelectionStoreContext value={store}>
        <ChatShareSelectionStateContext
          value={{ allSelected: false, isEditing: true, isSharing: blocked, isSelectingAll: false }}
        >
          <ChatShareSelectionActionsContext value={actions}>
            <ChatShareDragSelection listRef={listRef} topInset={topInset} bottomInset={bottomInset}>
              <Row id="a" />
              {showB ? <Row id="b" measureDirectly={measureBDirectly} /> : null}
              <Row id="c" />
              <Row id="disabled" enabled={false} />
            </ChatShareDragSelection>
          </ChatShareSelectionActionsContext>
        </ChatShareSelectionStateContext>
      </ChatShareSelectionStoreContext>
    );
    act(() => {
      if (renderer) renderer.update(tree);
      else {
        const createWithNodeMock = create as unknown as (
          element: ReactElement,
          options: {
            createNodeMock: (element: {
              props: { testID?: string; accessibilityElementsHidden?: boolean };
            }) => unknown;
          },
        ) => ReactTestRenderer;
        renderer = createWithNodeMock(tree, {
          createNodeMock: (element) => {
            const id = element.props.testID as keyof typeof measures | undefined;
            if (element.props.accessibilityElementsHidden) return {};
            return { measureInWindow: id ? measures[id] : measureViewport };
          },
        });
      }
    });
  };

  const pointer = (absoluteY: number): PointerEvent => ({ absoluteX: 25, absoluteY });
  const startDrag = (from: number, activatedAt: number) => {
    act(() => {
      mockPan.onBegin!(pointer(from), false);
      mockPan.onStart!(pointer(activatedAt), false);
    });
  };
  const finalize = (y: number, success: boolean) => {
    act(() => mockPan.onFinalize!(pointer(y), success));
  };
  const tap = (y: number, success = true) => {
    act(() => mockTap.onEnd!(pointer(y), success));
  };
  const frame = (time: number) => {
    const queued = [...frames.values()];
    frames.clear();
    act(() => queued.forEach((callback) => callback(time)));
  };

  beforeEach(() => {
    jest.clearAllMocks();
    store = createChatShareSelectionStore('already-selected');
    snapshot = { scrollOffset: 20, rows: snapshotRows };
    fallbackScrollOffset = 20;
    rowBTop = 210;
    rowBHeight = 70;
    viewportTop = 100;
    viewportHeight = 500;
    listRef = createRef<MessageListHandle>();
    listRef.current = {
      beginInteraction,
      endInteraction,
      scrollBy,
      scrollToMessage: async () => false,
      getVisibleRowSnapshot,
      getScrollOffset: () => fallbackScrollOffset,
    };
    frames = new Map();
    let frameId = 0;
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    jest.spyOn(global, 'cancelAnimationFrame').mockImplementation((id) => {
      if (id != null) frames.delete(id);
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('uses the list snapshot every frame without native row measurement and keeps edge scrolling', () => {
    render();
    startDrag(135, 150);
    frame(0);
    frame(16);
    expect(scrollBy).toHaveBeenCalledWith(expect.any(Number));

    act(() => mockPan.onUpdate!(pointer(235), false));
    frame(32);
    snapshot = { scrollOffset: 70, rows: snapshotRows };
    act(() => mockPan.onUpdate!(pointer(395), false));
    frame(48);
    finalize(395, true);

    expect(actions.selectMessages.mock.calls).toEqual([
      [['a'], true],
      [['b'], true],
      [['c'], true],
    ]);
    expect(beginInteraction).toHaveBeenCalledTimes(1);
    expect(endInteraction).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    expect(measureViewport).toHaveBeenCalledTimes(1);
    for (const measure of Object.values(measures)) expect(measure).not.toHaveBeenCalled();
  });

  test('falls back for an unknown row, translates its cached position through scrolling, and invalidates on layout changes', () => {
    snapshot = { scrollOffset: 20, rows: [snapshotRows[0], snapshotRows[2]] };
    render();
    tap(230);
    expect(actions.toggleMessage).toHaveBeenLastCalledWith('b');
    expect(measureB).toHaveBeenCalledTimes(1);
    expect(measureA).not.toHaveBeenCalled();
    expect(measureC).not.toHaveBeenCalled();

    snapshot = { ...snapshot, scrollOffset: 50 };
    tap(198);
    expect(actions.toggleMessage).toHaveBeenCalledTimes(2);
    expect(actions.toggleMessage).toHaveBeenLastCalledWith('b');
    expect(measureB).toHaveBeenCalledTimes(1);

    render({ showB: false });
    tap(198);
    expect(actions.toggleMessage).toHaveBeenCalledTimes(2);
    render();
    rowBTop = 195;
    tap(230);
    expect(measureB).toHaveBeenCalledTimes(2);

    rowBHeight = 75;
    act(() => renderer!.root.findByProps({ testID: 'b' }).props.onLayout(layoutEvent(75)));
    tap(267);
    expect(actions.toggleMessage).toHaveBeenCalledTimes(4);
    expect(actions.toggleMessage).toHaveBeenLastCalledWith('b');
    expect(measureB).toHaveBeenCalledTimes(3);
    expect(measureViewport).toHaveBeenCalledTimes(1);

    render({ topInset: 40 });
    tap(230);
    expect(measureViewport).toHaveBeenCalledTimes(2);
    expect(measureB).toHaveBeenCalledTimes(4);

    render({ topInset: 40, bottomInset: 80 });
    tap(230);
    expect(measureViewport).toHaveBeenCalledTimes(3);
    expect(measureB).toHaveBeenCalledTimes(5);

    const viewportView = renderer!.root
      .findAllByType(View)
      .find((view) => view.props.className === 'min-h-0 flex-1')!;
    act(() => viewportView.props.onLayout(layoutEvent(480)));
    tap(230);
    expect(measureViewport).toHaveBeenCalledTimes(4);
    expect(measureB).toHaveBeenCalledTimes(6);
  });

  test('waits for an outstanding native fallback on tap when no snapshot API is available', async () => {
    listRef.current!.getVisibleRowSnapshot = undefined;
    let complete: MeasureInWindowOnSuccessCallback | undefined;
    measureB.mockImplementationOnce((callback) => {
      complete = callback;
    });
    render();

    act(() => mockPan.onBegin!(pointer(235), false));
    tap(235);
    expect(actions.toggleMessage).not.toHaveBeenCalled();
    expect(measureB).toHaveBeenCalledTimes(1);

    await act(async () => complete!(0, 210, 320, 70));
    expect(actions.toggleMessage).toHaveBeenCalledTimes(1);
    expect(actions.toggleMessage).toHaveBeenCalledWith('b');

    fallbackScrollOffset = 50;
    tap(195);
    expect(actions.toggleMessage).toHaveBeenCalledTimes(2);
    expect(actions.toggleMessage).toHaveBeenLastCalledWith('b');
    expect(measureB).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['release', true, false],
    ['cancellation', false, false],
    ['blocked release', true, true],
  ] as const)(
    'commits a fast swipe tail only on a normal release (%s)',
    (_reason, success, blocked) => {
      render();
      startDrag(135, 150);
      frame(0);
      expect(actions.selectMessages.mock.calls).toEqual([[['a'], true]]);

      act(() => mockPan.onUpdate!(pointer(240), false));
      if (blocked) render({ blocked });
      snapshot = null;
      finalize(345, success);

      expect(actions.selectMessages.mock.calls).toEqual(
        success && !blocked
          ? [
              [['a'], true],
              [['b', 'c'], true],
            ]
          : [[['a'], true]],
      );
      expect(endInteraction).toHaveBeenCalledTimes(1);
      expect(frames.size).toBe(0);
      expect(measureB).not.toHaveBeenCalled();
    },
  );

  test('resolves the start and selects the release path before the first animation frame', () => {
    render();
    startDrag(135, 150);
    finalize(345, true);
    expect(actions.selectMessages).toHaveBeenCalledWith(['a', 'b', 'c'], true);
    expect(endInteraction).toHaveBeenCalledTimes(1);
  });

  test('discards the outgoing drag and native measurements on a list window switch', () => {
    snapshot = { scrollOffset: 20, rows: [snapshotRows[0], snapshotRows[2]] };
    render();
    startDrag(135, 150);
    frame(0);
    expect(measureB).toHaveBeenCalledTimes(1);

    const outgoingEndInteraction = listRef.current!.endInteraction;
    const endNewInteraction = jest.fn();
    listRef.current = { ...listRef.current!, endInteraction: endNewInteraction };
    finalize(345, true);
    expect(actions.selectMessages.mock.calls).toEqual([[['a'], true]]);
    expect(outgoingEndInteraction).toHaveBeenCalledTimes(1);
    expect(endNewInteraction).not.toHaveBeenCalled();

    rowBTop = 220;
    tap(240);
    expect(actions.toggleMessage).toHaveBeenCalledWith('b');
    expect(measureB).toHaveBeenCalledTimes(2);
    expect(measureViewport).toHaveBeenCalledTimes(2);
  });

  test('uses direct row bounds for timestamped rows so dragging through timestamp whitespace does not select them', () => {
    // Full LegendList row b spans window Y 210..280, while its inner selectable row starts at Y 240.
    rowBTop = 240;
    rowBHeight = 40;
    render({ measureBDirectly: true });

    startDrag(135, 150);
    frame(0);
    act(() => mockPan.onUpdate!(pointer(225), false));
    frame(16);
    finalize(225, true);

    expect(actions.selectMessages.mock.calls).toEqual([[['a'], true]]);
    expect(measureB).toHaveBeenCalledTimes(1);
    expect(measureA).not.toHaveBeenCalled();
    expect(measureC).not.toHaveBeenCalled();
  });
});
