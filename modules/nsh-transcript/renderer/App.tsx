import {
  effect,
  host,
  List,
  type ListRef,
  mount,
  nativeComponent,
  signal,
  type Signal,
  View,
} from 'nsh';

import {
  getMessageListScrollProgress,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  MESSAGE_LIST_TOP_PADDING,
  SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD,
} from '../../../packages/ui/src/components/transcript-list/list-metrics';
import type { TranscriptEvent, TranscriptPacket } from '../protocol';

function post(event: TranscriptEvent) {
  host.post('transcript', JSON.stringify(event));
}

const ESTIMATED_ROW_HEIGHT = 180;
type Cell = { id: string; height: Signal<number> };
const MessageSlot = nativeComponent<
  { messageId: string },
  { sizeChange: { messageId: string; height: number } }
>('cherry.message', {
  props: ['messageId'],
  events: ['sizeChange'],
});

function MessageCell(props: { cell: Cell; bind: (id: string) => () => void }) {
  effect(() => props.bind(props.cell.id));
  return (
    <MessageSlot
      testID={'nsh-message-' + props.cell.id}
      class="w-full"
      style={{ height: props.cell.height() }}
      messageId={props.cell.id}
      onSizeChange={({ messageId, height }) => {
        if (messageId === props.cell.id && Number.isFinite(height) && height > 0) {
          props.cell.height.set(height);
        }
      }}
    />
  );
}

function App() {
  const initial: TranscriptPacket = JSON.parse(String(host.params.initial));
  if (!initial.order) throw new Error('Missing initial transcript');
  const insets = signal({ top: 0, bottom: 0 });
  const cells = signal<Cell[]>([]);
  let byId = new Map<string, Cell>();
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
  let visible = new Set<string>();

  // Include the list's overscan so a row can be measured before it becomes visible.
  // A jump can recycle many cells at once. Send their final bindings together so React
  // never mounts intermediate assignments or drops a row that only changed position.
  const mounted = new Set<string>();
  let reportScheduled = false;
  function reportMounted() {
    if (reportScheduled) return;
    reportScheduled = true;
    requestAnimationFrame(() => {
      reportScheduled = false;
      post({ kind: 'mounted', ids: Array.from(mounted) });
    });
  }
  function bindMessage(id: string) {
    mounted.add(id);
    reportMounted();
    return () => {
      mounted.delete(id);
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

  function followLatest() {
    list?.scrollToEnd({ animated: false });
    reading = false;
    tailVisible = true;
    progress = 1;
    void reportPosition(true);
  }

  function acknowledge(scrollTo?: string) {
    const index = scrollTo ? cells().findIndex((cell) => cell.id === scrollTo) : -1;
    if (scrollTo && list && index >= 0) {
      reading = true;
      list.scrollToIndex({ index, viewOffset: insets().top, animated: false });
      // Confirm a jump only after the native list has reported the target. Otherwise Cherry
      // resolves an exact history window using the normal conversation navigator.
      requestAnimationFrame(async () => {
        const top = await list?.measureScrollPosition();
        const reached = visible.has(scrollTo) || top?.index === index ? scrollTo : undefined;
        post({ kind: 'applied', sequence, reached });
        void reportPosition(true);
      });
    } else {
      post({ kind: 'applied', sequence });
    }
  }

  function apply(packet: TranscriptPacket) {
    if (packet.sequence === sequence) return;
    if (packet.sequence !== sequence + 1) throw new Error('Out-of-order transcript');
    if (packet.insets) insets.set(packet.insets);
    if (packet.order) {
      // Keep the measurement with the logical row across a prepend or a recycled slot.
      const ordered = packet.order.map(
        (id) => byId.get(id) ?? { id, height: signal(ESTIMATED_ROW_HEIGHT) },
      );
      byId = new Map(ordered.map((cell) => [cell.id, cell]));
      cells.set(ordered);
    }
    sequence = packet.sequence;
    if (packet.followEnd) followLatest();
    if (ready) acknowledge(packet.scrollTo);
  }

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
        keyExtractor={(cell) => cell.id}
        initialScrollAtEnd={start < 0}
        initialScrollIndex={start >= 0 ? start : undefined}
        class="flex-1"
        contentStyle={{
          paddingTop: insets().top + MESSAGE_LIST_TOP_PADDING,
          paddingBottom: insets().bottom,
        }}
        estimatedItemSize={ESTIMATED_ROW_HEIGHT}
        keyboardDismissMode="on-drag"
        maintainVisibleContentPosition={{
          autoscrollToBottomThreshold: SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD,
        }}
        onLayout={({ bounds }) => {
          if (bounds.size.height <= 0 || bounds.size.width <= 0) return;
          if (ready) {
            if (!reading && !dragging) list?.scrollToEnd({ animated: false });
            return;
          }
          ready = true;
          if (start >= 0 && initial.initialOffset) {
            list?.scrollToIndex({
              index: start,
              viewOffset: -initial.initialOffset,
              animated: false,
            });
          }
          acknowledge();
        }}
        onLoadMoreAtStart={() => post({ kind: 'older' })}
        loadMoreAtStartThreshold={0.3}
        onViewableItemsChange={({ viewableItems }) => {
          visible = new Set(viewableItems.map((item) => item.key));
        }}
        onScrollDragStart={() => {
          dragging = true;
        }}
        onScrollDragEnd={() => {
          dragging = false;
        }}
        onScrollEnd={() => {
          void reportPosition(true);
        }}
        onScroll={(event) => {
          const offset = event.offset.y;
          const height = event.contentSize.height;
          const viewport = event.size.height;
          const away = !isScrollToBottomButtonHidden(offset, height, viewport);
          const inView = isMessageListLiveTailInView(
            offset,
            height,
            viewport,
            insets().bottom,
            tailVisible,
          );
          const changed = reading !== away || tailVisible !== inView;
          reading = away;
          tailVisible = inView;
          progress = Math.round(getMessageListScrollProgress(offset, height, viewport) * 100) / 100;
          void reportPosition(changed);
        }}
      >
        {(cell) => <MessageCell cell={cell()} bind={bindMessage} />}
      </List>
    </View>
  );
}

mount(App);
