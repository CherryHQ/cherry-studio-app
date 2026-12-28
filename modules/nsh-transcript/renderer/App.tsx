import { batch, host, List, type ListRef, mount, reduceMotion, signal, View } from 'nsh';

import {
  getMessageListScrollProgress,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  MESSAGE_LIST_TOP_PADDING,
  SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD,
} from '../../../packages/ui/src/components/transcript-list/list-metrics';
import type {
  TranscriptEvent,
  TranscriptPacket,
  TranscriptPartUpdate,
  TranscriptUpdate,
} from '../protocol';
import { type Cell, MessageCell } from './messageRow';

const ESTIMATED_ROW_HEIGHT = 180;

function App() {
  const initial: TranscriptPacket = JSON.parse(String(host.params.initial));
  if (!initial.order || !initial.appearance) throw new Error('Missing initial transcript');
  const theme = signal(initial.appearance);
  const insets = signal({ top: 0, bottom: 0 });
  const cells = signal<Cell[]>([]);
  const holdPosition = signal(false);
  const followingReply = signal(false);
  let byId = new Map<string, Cell>();
  let current = initial;
  let sequence = 0;
  let list: ListRef | undefined;
  let ready = false;
  const start = initial.initialMessageId ? initial.order.indexOf(initial.initialMessageId) : -1;
  let reading = start >= 0;
  let tailVisible = !reading;
  let dragging = false;
  let progress = start < 0 ? 1 : 0;
  let lastProgress = -1;
  let measurement = 0;
  let offset = 0;
  let viewportHeight = 0;
  let visible = new Map<string, Cell>();

  function post(event: TranscriptEvent) {
    // Opening a disclosure is a request to read here, even at the live tail.
    if (event.kind === 'action' && event.part) {
      const part = byId.get(event.id)?.parts().get(event.part)?.part;
      if (part?.expanded === false) {
        followingReply.set(false);
        holdPosition.set(true);
      }
    }
    host.post('transcript', JSON.stringify({ ...event, windowId: current.windowId }));
  }

  // Subscribe to display data for the visible rows and the list's overscan.
  // A jump can recycle many cells at once. Send their final bindings together so React
  // never mounts intermediate assignments or drops a row that only changed position.
  const mounted = new Set<{ cell: Cell }>();
  let subscribed = new Set<Cell>();
  let upcoming: Cell[] = [];
  let reportScheduled = false;
  function reportMounted() {
    if (reportScheduled) return;
    reportScheduled = true;
    requestAnimationFrame(() => {
      reportScheduled = false;
      const requested = new Set<Cell>();
      for (const cell of visible.values()) if (byId.get(cell.id) === cell) requested.add(cell);
      for (const { cell } of mounted) if (byId.get(cell.id) === cell) requested.add(cell);
      for (const cell of upcoming) if (byId.get(cell.id) === cell) requested.add(cell);
      if (
        requested.size === subscribed.size &&
        [...requested].every((cell) => subscribed.has(cell))
      )
        return;
      for (const cell of subscribed) {
        if (!requested.has(cell)) {
          cell.update.set(undefined);
          cell.parts.set(new Map());
        }
      }
      subscribed = requested;
      post({ kind: 'mounted', ids: Array.from(requested, (cell) => cell.id) });
    });
  }
  function bindMessage(cell: Cell) {
    // A recycled slot can acquire a row before its previous slot releases it.
    const binding = { cell };
    mounted.add(binding);
    reportMounted();
    return () => {
      mounted.delete(binding);
      reportMounted();
    };
  }

  // A prepend can race an asynchronous measurement. Interpret the index in its original order.
  async function reportPosition(force = false) {
    if (!ready || !list || (!force && progress === lastProgress)) return;
    const request = ++measurement;
    const order = cells();
    const position = reading ? await list.measureScrollPosition() : null;
    if (request !== measurement || order !== cells() || (reading && !position)) return;
    const id = position ? order[position.index]?.id : '';
    if (id === undefined) return;
    lastProgress = progress;
    post({ kind: 'position', id, offset: position?.offset ?? 0, progress, tailVisible });
  }

  function updatePosition(height: number) {
    const away = !isScrollToBottomButtonHidden(offset, height, viewportHeight);
    const inView = isMessageListLiveTailInView(
      offset,
      height,
      viewportHeight,
      insets().bottom,
      tailVisible,
    );
    const changed = reading !== away || tailVisible !== inView;
    reading = away;
    tailVisible = inView;
    progress = Math.round(getMessageListScrollProgress(offset, height, viewportHeight) * 100) / 100;
    void reportPosition(changed);
  }

  function followLatest() {
    followingReply.set(false);
    holdPosition.set(false);
    list?.scrollToEnd({ animated: false });
    reading = false;
    tailVisible = true;
    progress = 1;
    void reportPosition(true);
  }

  function acknowledge(scrollTo?: string, viewOffset = insets().top) {
    const index = scrollTo ? cells().findIndex((cell) => cell.id === scrollTo) : -1;
    if (scrollTo && list && index >= 0) {
      followingReply.set(false);
      const owner = current;
      reading = true;
      list.scrollToIndex({ index, viewOffset, animated: false });
      // Confirm a jump only after the native list has reported the target. Otherwise Cherry
      // resolves an exact history window using the normal conversation navigator.
      requestAnimationFrame(async () => {
        const top = await list?.measureScrollPosition();
        if (owner !== current) return;
        const reached =
          visible.has(owner.windowId + ':' + scrollTo) || top?.index === index
            ? scrollTo
            : undefined;
        post({ kind: 'applied', sequence, reached });
        void reportPosition(true);
      });
    } else {
      post({ kind: 'applied', sequence });
    }
  }

  function placeWindow() {
    if (current !== initial && !current.initialMessageId) followLatest();
    acknowledge(
      current.initialMessageId,
      current.initialOffset === undefined ? undefined : -current.initialOffset,
    );
  }

  function apply(packet: TranscriptPacket) {
    if (packet.windowId !== current.windowId) return;
    if (packet.sequence === sequence) return;
    if (packet.sequence !== sequence + 1) throw new Error('Out-of-order transcript');
    if (packet.appearance) theme.set(packet.appearance);
    if (packet.insets) insets.set(packet.insets);
    if (packet.order) {
      // Keep the measurement with the logical row across a prepend or a recycled slot.
      const ordered = packet.order.map(
        (id) =>
          byId.get(id) ?? {
            id,
            key: packet.windowId + ':' + id,
            update: signal<TranscriptUpdate | undefined>(undefined),
            parts: signal(new Map<string, TranscriptPartUpdate>()),
          },
      );
      byId = new Map(ordered.map((cell) => [cell.id, cell]));
      if (upcoming.length) {
        upcoming = [];
        reportMounted();
      }
      if (ordered.at(-1) !== cells().at(-1)) followingReply.set(false);
      cells.set(ordered);
    }
    batch(() => {
      for (const update of packet.rows ?? []) {
        const cell = byId.get(update.id);
        if (!cell || !subscribed.has(cell)) continue;
        if (cell === cells().at(-1)) {
          const previous = cell.update()?.row;
          if (followingReply() && !update.row.pending) followLatest();
          else if (previous?.pending && update.row.pending && previous.text !== update.row.text) {
            followingReply.set(!reading && !dragging && !holdPosition() && !reduceMotion());
          }
        }
        cell.update.set(update);
      }
      if (!packet.parts) return;
      const changes = new Map<Cell, Map<string, TranscriptPartUpdate>>();
      for (const update of packet.parts) {
        const cell = byId.get(update.id);
        if (!cell || !subscribed.has(cell)) continue;
        const next = changes.get(cell) ?? new Map(cell.parts());
        if (update.part) next.set(update.key, update);
        else next.delete(update.key);
        changes.set(cell, next);
      }
      for (const [cell, parts] of changes) cell.parts.set(parts);
    });
    sequence = packet.sequence;
    if (!ready) return;
    if (sequence === 1) {
      placeWindow();
      return;
    }
    if (packet.followEnd) followLatest();
    acknowledge(packet.scrollTo);
  }

  // Reuse the list, but no row, measurement or pending jump belongs to the next window.
  host.on<string>('window', (json) => {
    const packet: TranscriptPacket = JSON.parse(json);
    if (packet.sequence !== 1 || !packet.order) throw new Error('Missing transcript window');
    current = packet;
    sequence = 0;
    byId.clear();
    mounted.clear();
    subscribed.clear();
    visible.clear();
    dragging = false;
    offset = 0;
    holdPosition.set(false);
    reading = Boolean(packet.initialMessageId);
    tailVisible = !reading;
    progress = reading ? 0 : 1;
    lastProgress = -1;
    apply(packet);
  });
  host.on<string>('patch', (json) => apply(JSON.parse(json)));
  apply(initial);

  return (
    <View class="flex-1">
      <List
        ref={(ref) => {
          list = ref;
        }}
        testID="nsh-message-list"
        each={cells()}
        keyExtractor={(cell) => cell.key}
        initialScrollAtEnd={start < 0}
        initialScrollIndex={start >= 0 ? start : undefined}
        class="flex-1"
        contentStyle={{
          paddingTop: insets().top + MESSAGE_LIST_TOP_PADDING,
          paddingBottom: insets().bottom,
        }}
        estimatedItemSize={ESTIMATED_ROW_HEIGHT}
        keyboardDismissMode="on-drag"
        scrollEventThrottle={32}
        maintainVisibleContentPosition={
          holdPosition() || followingReply()
            ? {}
            : { autoscrollToBottomThreshold: SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD }
        }
        onLayout={({ bounds }) => {
          if (bounds.size.height <= 0 || bounds.size.width <= 0) return;
          viewportHeight = bounds.size.height;
          if (ready) {
            if (!reading && !dragging && !holdPosition()) list?.scrollToEnd({ animated: false });
            return;
          }
          ready = true;
          placeWindow();
        }}
        onLoadMore={() => post({ kind: 'newer' })}
        onLoadMoreAtStart={() => post({ kind: 'older' })}
        loadMoreAtStartThreshold={0.3}
        onPrefetch={({ first, last }) => {
          upcoming = cells().slice(first, last + 1);
          reportMounted();
        }}
        onViewableItemsChange={({ viewableItems }) => {
          visible = new Map(viewableItems.map(({ key, item }) => [key, item]));
          reportMounted();
        }}
        onScrollDragStart={() => {
          dragging = true;
          followingReply.set(false);
          holdPosition.set(false);
        }}
        onScrollDragEnd={() => {
          dragging = false;
        }}
        onScrollEnd={() => {
          void reportPosition(true);
        }}
        onContentSizeChange={({ size }) => {
          // Retarget the native scroll on measured line growth, even for small
          // steps that automatic end anchoring would otherwise apply instantly.
          if (followingReply()) list?.scrollToEnd({ animated: !reduceMotion() });
          // An expanded row can move the tail without emitting a scroll event.
          if (holdPosition() && viewportHeight > 0) updatePosition(size.height);
        }}
        onScroll={(event) => {
          if (event.offset.y < offset) followingReply.set(false);
          offset = event.offset.y;
          viewportHeight = event.size.height;
          if (!followingReply()) updatePosition(event.contentSize.height);
        }}
      >
        {(cell) => <MessageCell cell={cell()} theme={theme()} post={post} bind={bindMessage} />}
      </List>
    </View>
  );
}

mount(App);
