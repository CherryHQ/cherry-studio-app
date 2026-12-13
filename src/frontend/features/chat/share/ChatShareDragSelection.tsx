import { ContentStack } from '@cherrystudio/ui/layout';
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

import type {
  MessageListHandle,
  MessageListVisibleRow,
  MessageListVisibleRowSnapshot,
} from '@/frontend/components/Message';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { createFrameLoop } from '@/frontend/utils/scheduling';

import {
  ChatShareSelectionStoreContext,
  useChatShareSelectionActions,
  useChatShareSelectionState,
  useIsChatShareSelecting,
} from './chatShareSelection';

type WindowRect = { top: number; height: number };
type NativeMeasurement = { rect?: WindowRect; pending?: Promise<void> };
type SelectionLayout = {
  rows: Map<string, ViewInstance>;
  directRows: Set<string>;
  fallbackRows: Map<string, { measurement: NativeMeasurement; scrollOffset: number }>;
  rowVersion: number;
  viewportVersion: number;
};
const SelectionLayoutContext = createContext<SelectionLayout | null>(null);
const EDGE_HEIGHT = 64;
const SCROLL_SPEED = 600;
type SelectionActions = Pick<
  ReturnType<typeof useChatShareSelectionActions>,
  'selectMessages' | 'toggleMessage'
>;

export function useChatShareDragRow(id: string, enabled: boolean, measureDirectly = false) {
  const layout = use(SelectionLayoutContext);
  const ref = useCallback(
    (row: ViewInstance | null) => {
      if (!layout || !enabled || !row) return;
      layout.rows.set(id, row);
      if (measureDirectly) layout.directRows.add(id);
      else layout.directRows.delete(id);
      layout.fallbackRows.delete(id);
      layout.rowVersion++;
      return () => {
        if (layout.rows.get(id) !== row) return;
        layout.rows.delete(id);
        layout.directRows.delete(id);
        layout.fallbackRows.delete(id);
        layout.rowVersion++;
      };
    },
    [enabled, id, layout, measureDirectly],
  );
  const onLayout = useCallback(() => {
    if (!layout) return;
    // A height change can also move the rows below this one.
    layout.fallbackRows.clear();
    layout.rowVersion++;
  }, [layout]);
  return { ref, onLayout };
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
  const [layout] = useState<SelectionLayout>(() => ({
    rows: new Map(),
    directRows: new Set(),
    fallbackRows: new Map(),
    rowVersion: 0,
    viewportVersion: 0,
  }));
  const handleViewportLayout = useCallback(() => {
    layout.viewportVersion++;
  }, [layout]);
  return (
    <SelectionLayoutContext value={layout}>
      <ContentStack
        ref={viewport}
        size="viewport"
        collapsable={false}
        onLayout={handleViewportLayout}
      >
        {children}
        {isSelecting ? (
          <SelectionColumn
            layout={layout}
            viewport={viewport}
            listRef={listRef}
            topInset={topInset}
            bottomInset={bottomInset}
          />
        ) : null}
      </ContentStack>
    </SelectionLayoutContext>
  );
}

function SelectionColumn({
  layout,
  viewport,
  listRef,
  topInset,
  bottomInset,
}: {
  layout: SelectionLayout;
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
    createDragSelectionController(layout, viewport, listRef, store, readControls),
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
          .onFinalize(controller.finalize),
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

function measureWindow(view: ViewInstance): NativeMeasurement {
  const measurement: NativeMeasurement = {};
  let complete = false;
  const pending = new Promise<void>((resolve) => {
    view.measureInWindow((_x, top, _width, height) => {
      if (Number.isFinite(top) && Number.isFinite(height) && height > 0) {
        measurement.rect = { top, height };
      }
      complete = true;
      measurement.pending = undefined;
      resolve();
    });
  });
  if (!complete) measurement.pending = pending;
  return measurement;
}

type GeometryCache = {
  list: MessageListHandle | null;
  dataKey?: string;
  topInset: number;
  bottomInset: number;
  viewportVersion: number;
  rowVersion: number;
  viewport?: NativeMeasurement;
  lastSnapshot?: MessageListVisibleRowSnapshot;
};

type Drag = {
  list: MessageListHandle | null;
  y: number;
  previousY: number;
  startY: number;
  selected?: boolean;
  visited: Set<string>;
  time?: number;
};

function hitRow(rows: readonly MessageListVisibleRow[], y: number) {
  return rows.find((row) => y >= row.top && y <= row.bottom);
}

/** Event-owned state keeps native recognizers stable while individual checkboxes update. */
function createDragSelectionController(
  layout: SelectionLayout,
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
  let drag: Drag | undefined;
  let active = false;
  let gestureSequence = 0;
  let cache: GeometryCache | undefined;

  const getGeometryCache = (dataKey?: string) => {
    const { topInset, bottomInset } = readControls();
    const { rowVersion, viewportVersion } = layout;
    const list = listRef.current;
    if (
      !cache ||
      cache.list !== list ||
      cache.dataKey !== dataKey ||
      cache.topInset !== topInset ||
      cache.bottomInset !== bottomInset ||
      cache.viewportVersion !== viewportVersion
    ) {
      layout.fallbackRows.clear();
      cache = { list, dataKey, topInset, bottomInset, viewportVersion, rowVersion };
    } else if (cache.rowVersion !== rowVersion) {
      cache.rowVersion = rowVersion;
      cache.lastSnapshot = undefined;
    }
    return cache;
  };

  const readGeometry = (mode: 'measure' | 'cached' | 'release') => {
    const snapshot = listRef.current?.getVisibleRowSnapshot?.();
    const geometry = getGeometryCache(snapshot?.dataKey);
    if (snapshot?.rows.length) geometry.lastSnapshot = snapshot;
    const rowSnapshot =
      mode === 'release' && !snapshot?.rows.length ? geometry.lastSnapshot : snapshot;
    const scrollOffset =
      snapshot?.scrollOffset ?? geometry.list?.getScrollOffset?.() ?? rowSnapshot?.scrollOffset;
    const offset = scrollOffset ?? 0;

    if (mode === 'measure' && !geometry.viewport && viewport.current) {
      geometry.viewport = measureWindow(viewport.current);
    }

    const rect = geometry.viewport?.rect;
    const pending: Promise<void>[] = [];
    if (geometry.viewport?.pending) pending.push(geometry.viewport.pending);

    const rows: MessageListVisibleRow[] = [];
    const known = new Set<string>();
    for (const row of rowSnapshot?.rows ?? []) {
      if (!layout.rows.has(row.id) || layout.directRows.has(row.id)) continue;
      known.add(row.id);
      layout.fallbackRows.delete(row.id);
      if (rect) {
        const delta = rect.top - offset;
        rows.push({ id: row.id, top: row.top + delta, bottom: row.bottom + delta });
      }
    }

    for (const [id, view] of layout.rows) {
      if (known.has(id)) continue;
      let fallback = layout.fallbackRows.get(id);
      if (!fallback && mode === 'measure') {
        fallback = { measurement: measureWindow(view), scrollOffset: offset };
        layout.fallbackRows.set(id, fallback);
      }
      if (fallback?.measurement.pending) pending.push(fallback.measurement.pending);
      const measured = fallback?.measurement.rect;
      if (fallback && measured) {
        const top = measured.top + fallback.scrollOffset - offset;
        rows.push({ id, top, bottom: top + measured.height });
      }
    }

    return { geometry, offsetKnown: scrollOffset !== undefined, pending, rect, rows };
  };

  const selectCrossedRows = (current: Drag, rows: readonly MessageListVisibleRow[]) => {
    if (current.selected === undefined) {
      const start = hitRow(rows, current.startY);
      if (!start) return false;
      current.selected = !store.getSnapshot().has(start.id);
    }

    const low = Math.min(current.previousY, current.y);
    const high = Math.max(current.previousY, current.y);
    const crossed: string[] = [];
    for (const row of rows) {
      if (row.bottom >= low && row.top <= high && !current.visited.has(row.id)) {
        current.visited.add(row.id);
        crossed.push(row.id);
      }
    }
    if (crossed.length) readControls().actions.selectMessages(crossed, current.selected);
    return true;
  };

  const loop = createFrameLoop((time) => {
    const current = drag;
    if (!current) return;
    if (readControls().blocked || current.list !== listRef.current) {
      stop();
      return;
    }

    const { geometry, offsetKnown, pending, rect, rows } = readGeometry('measure');
    if (!selectCrossedRows(current, rows)) {
      if (!pending.length) stop();
      return;
    }
    // A late fallback measurement still needs to see the untested portion of the sweep.
    if (!pending.length) current.previousY = current.y;

    const elapsed =
      current.time === undefined ? 0 : Math.min(32, Math.max(0, time - current.time)) / 1000;
    current.time = time;
    if (!rect || !elapsed) return;

    const upper = rect.top + geometry.topInset;
    const lower = rect.top + rect.height - geometry.bottomInset;
    const direction =
      current.y < upper + EDGE_HEIGHT
        ? -Math.min(1, (upper + EDGE_HEIGHT - current.y) / EDGE_HEIGHT)
        : current.y > lower - EDGE_HEIGHT
          ? Math.min(1, (current.y - lower + EDGE_HEIGHT) / EDGE_HEIGHT)
          : 0;
    if (direction) {
      current.list?.scrollBy(direction * SCROLL_SPEED * elapsed);
      if (!offsetKnown) layout.fallbackRows.clear();
    }
  });

  const stop = () => {
    const current = drag;
    drag = undefined;
    loop.stop();
    current?.list?.endInteraction();
  };

  return {
    attach() {
      active = true;
      return () => {
        active = false;
        gestureSequence++;
        stop();
        cache = undefined;
        layout.fallbackRows.clear();
      };
    },
    begin(event: { absoluteX: number; absoluteY: number }) {
      gestureSequence++;
      startX = event.absoluteX;
      startY = event.absoluteY;
      // Prime native measurements before the first frame or a quick release.
      if (active && !readControls().blocked) readGeometry('measure');
    },
    start(event: { absoluteX: number; absoluteY: number }) {
      // Android resets translation on activation; absolute coordinates retain the native-slop movement.
      if (
        !active ||
        readControls().blocked ||
        !Number.isFinite(startY) ||
        !Number.isFinite(event.absoluteY) ||
        Math.abs(event.absoluteX - startX) >= Math.abs(event.absoluteY - startY)
      )
        return;
      const list = listRef.current;
      list?.beginInteraction();
      drag = { list, y: event.absoluteY, previousY: startY, startY, visited: new Set() };
      loop.start();
    },
    move(event: { absoluteY: number }) {
      if (drag && Number.isFinite(event.absoluteY)) drag.y = event.absoluteY;
    },
    finalize(event: { absoluteY: number }, success: boolean) {
      const current = drag;
      if (success && current && !readControls().blocked && current.list === listRef.current) {
        if (Number.isFinite(event.absoluteY)) current.y = event.absoluteY;
        selectCrossedRows(current, readGeometry('release').rows);
      }
      stop();
    },
    tap(event: { absoluteY: number }, success: boolean) {
      if (!success || !active || readControls().blocked) return;
      const sequence = ++gestureSequence;
      const { geometry, pending, rows } = readGeometry('measure');
      const hit = hitRow(rows, event.absoluteY);
      if (hit) {
        readControls().actions.toggleMessage(hit.id);
      } else if (pending.length) {
        void Promise.all(pending).then(() => {
          const { actions, blocked } = readControls();
          const nextGeometry = getGeometryCache(
            listRef.current?.getVisibleRowSnapshot?.()?.dataKey,
          );
          if (!active || blocked || sequence !== gestureSequence || nextGeometry !== geometry)
            return;
          const measured = hitRow(readGeometry('cached').rows, event.absoluteY);
          if (measured) actions.toggleMessage(measured.id);
        });
      }
    },
  };
}
