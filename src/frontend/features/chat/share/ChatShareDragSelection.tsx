import {
  createContext,
  type ContextType,
  type PropsWithChildren,
  type RefObject,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import type { MessageListHandle } from '@/frontend/components/Message';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { createFrameLoop } from '@/frontend/utils/scheduling';

import {
  ChatShareSelectionStoreContext,
  useChatShareSelectionActions,
  useChatShareSelectionState,
  useIsChatShareSelecting,
} from './chatShareSelection';

type RowRefs = Map<string, ViewInstance>;
const RowsContext = createContext<RowRefs | null>(null);
const EDGE_HEIGHT = 64;
const SCROLL_SPEED = 600;
type MeasuredRow = { id: string; top: number; bottom: number };
type SelectionActions = Pick<
  ReturnType<typeof useChatShareSelectionActions>,
  'selectMessages' | 'toggleMessage'
>;

export function useChatShareDragRow(id: string, enabled: boolean) {
  const rows = use(RowsContext);
  return useCallback(
    (row: ViewInstance | null) => {
      if (!rows || !enabled || !row) return;
      rows.set(id, row);
      return () => {
        if (rows.get(id) === row) rows.delete(id);
      };
    },
    [enabled, id, rows],
  );
}

/** Only the checkbox column claims a pan. Body scrolling and stationary selection stay native. */
export function ChatShareDragSelection({
  children,
  listRef,
  topInset,
  bottomInset,
}: PropsWithChildren<{
  listRef: RefObject<MessageListHandle | null>;
  topInset: number;
  bottomInset: number;
}>) {
  const isSelecting = useIsChatShareSelecting();
  const viewport = useRef<ViewInstance>(null);
  const [rows] = useState<RowRefs>(() => new Map());
  return (
    <RowsContext value={rows}>
      <View ref={viewport} className="min-h-0 flex-1" collapsable={false}>
        {children}
        {isSelecting ? (
          <SelectionColumn
            rows={rows}
            viewport={viewport}
            listRef={listRef}
            topInset={topInset}
            bottomInset={bottomInset}
          />
        ) : null}
      </View>
    </RowsContext>
  );
}

function SelectionColumn({
  rows,
  viewport,
  listRef,
  topInset,
  bottomInset,
}: {
  rows: RowRefs;
  viewport: RefObject<ViewInstance | null>;
  listRef: RefObject<MessageListHandle | null>;
  topInset: number;
  bottomInset: number;
}) {
  const { isSharing, isSelectingAll } = useChatShareSelectionState();
  const actions = useChatShareSelectionActions();
  const store = use(ChatShareSelectionStoreContext)!;
  const blocked = isSharing || isSelectingAll;
  const readControls = useCommittedCallback(() => ({ actions, topInset, bottomInset, blocked }));
  const [controller] = useState(() =>
    createDragSelectionController(rows, viewport, listRef, store, readControls),
  );
  const attach = useCallback(
    (view: ViewInstance | null) => {
      if (view) return controller.attach();
    },
    [controller],
  );
  const gesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Pan()
          .enabled(!blocked)
          .maxPointers(1)
          .runOnJS(true)
          .onBegin(controller.begin)
          .onStart(controller.start)
          .onUpdate(controller.move)
          .onFinalize(controller.stop),
        Gesture.Tap().enabled(!blocked).runOnJS(true).onEnd(controller.tap),
      ),
    [blocked, controller],
  );
  return (
    <GestureDetector gesture={gesture}>
      <View
        ref={attach}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute w-10"
        style={{ left: 14, top: topInset, bottom: bottomInset }}
      />
    </GestureDetector>
  );
}

/** Event-owned state keeps native recognizers stable while individual checkboxes update. */
function createDragSelectionController(
  rows: RowRefs,
  viewport: RefObject<ViewInstance | null>,
  listRef: RefObject<MessageListHandle | null>,
  store: NonNullable<ContextType<typeof ChatShareSelectionStoreContext>>,
  readControls: () => {
    actions: SelectionActions;
    topInset: number;
    bottomInset: number;
    blocked: boolean;
  },
) {
  let startX = 0;
  let startY = 0;
  let drag:
    | {
        y: number;
        previousY: number;
        startY: number;
        selected?: boolean;
        visited: Set<string>;
        time?: number;
      }
    | undefined;
  let active = false;
  const measureRows = () =>
    Promise.all(
      [...rows].map(
        ([id, row]) =>
          new Promise<MeasuredRow | undefined>((resolve) => {
            row.measureInWindow((_x, top, _width, height) =>
              resolve(
                height > 0 && rows.get(id) === row ? { id, top, bottom: top + height } : undefined,
              ),
            );
          }),
      ),
    ).then((values) => values.filter((row): row is MeasuredRow => Boolean(row)));
  const loop = createFrameLoop((time) => {
    const current = drag;
    if (!current) return;
    if (readControls().blocked) {
      stop();
      return;
    }
    return measureRows().then((measured) => {
      if (drag !== current) return;
      const { actions, blocked } = readControls();
      if (blocked) {
        stop();
        return;
      }
      if (current.selected === undefined) {
        const start = measured.find(
          (row) => current.startY >= row.top && current.startY <= row.bottom,
        );
        if (!start) {
          stop();
          return;
        }
        current.selected = !store.getSnapshot().has(start.id);
      }
      const low = Math.min(current.previousY, current.y),
        high = Math.max(current.previousY, current.y);
      const crossed = measured.filter(
        (row) => row.bottom >= low && row.top <= high && !current.visited.has(row.id),
      );
      crossed.forEach((row) => current.visited.add(row.id));
      if (crossed.length)
        actions.selectMessages(
          crossed.map((row) => row.id),
          current.selected,
        );
      current.previousY = current.y;
      const elapsed =
        current.time === undefined ? 0 : Math.min(32, Math.max(0, time - current.time)) / 1000;
      current.time = time;
      viewport.current?.measureInWindow((_x, top, _width, height) => {
        if (drag !== current) return;
        const { bottomInset, topInset, blocked } = readControls();
        if (blocked) {
          stop();
          return;
        }
        const upper = top + topInset,
          lower = top + height - bottomInset;
        const direction =
          current.y < upper + EDGE_HEIGHT
            ? -Math.min(1, (upper + EDGE_HEIGHT - current.y) / EDGE_HEIGHT)
            : current.y > lower - EDGE_HEIGHT
              ? Math.min(1, (current.y - lower + EDGE_HEIGHT) / EDGE_HEIGHT)
              : 0;
        if (direction) listRef.current?.scrollBy(direction * SCROLL_SPEED * elapsed);
      });
    });
  });
  const stop = () => {
    const wasDragging = Boolean(drag);
    drag = undefined;
    loop.stop();
    if (wasDragging) listRef.current?.endInteraction();
  };
  return {
    attach() {
      active = true;
      return () => {
        active = false;
        stop();
      };
    },
    begin(event: { absoluteX: number; absoluteY: number }) {
      startX = event.absoluteX;
      startY = event.absoluteY;
    },
    start(event: { absoluteX: number; absoluteY: number }) {
      // Android resets translation on activation; absolute coordinates retain the native-slop movement.
      if (
        !active ||
        readControls().blocked ||
        Math.abs(event.absoluteX - startX) >= Math.abs(event.absoluteY - startY)
      )
        return;
      listRef.current?.beginInteraction();
      drag = { y: startY, previousY: startY, startY, visited: new Set() };
      loop.start();
    },
    move(event: { absoluteY: number }) {
      if (drag) drag.y = event.absoluteY;
    },
    stop,
    tap(event: { absoluteY: number }, success: boolean) {
      if (!success || !active || readControls().blocked) return;
      void measureRows().then((measured) => {
        const { actions, blocked } = readControls();
        if (!active || blocked) return;
        const hit = measured.find(
          (row) => event.absoluteY >= row.top && event.absoluteY <= row.bottom,
        );
        if (hit) actions.toggleMessage(hit.id);
      });
    },
  };
}
