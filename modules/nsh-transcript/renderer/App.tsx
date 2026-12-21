import {
  batch,
  effect,
  host,
  linkedSignal,
  List,
  type ListRef,
  mount,
  nativeComponent,
  signal,
  View,
} from 'nsh';

import type { TranscriptEvent, TranscriptPacket, TranscriptRow } from '../protocol';
import { Icon } from './icons';
import { type Cell, messageRow, processExpanded } from './messageRow';

function post(event: TranscriptEvent) {
  host.post('transcript', JSON.stringify(event));
}

function sameIds(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

const ESTIMATED_ROW_HEIGHT = 180;
const MessageSlot = nativeComponent<
  { messageId: string },
  { sizeChange: { messageId: string; height: number } }
>('cherry.message', {
  props: ['messageId'],
  events: ['sizeChange'],
});

function InlineMessage(props: { cell: Cell; bind: (id: string) => () => void }) {
  effect(() => props.bind(props.cell.id));
  // The cell is recycled. Keep the last measurement with the message so returning to a
  // tall card does not collapse it to a placeholder while React remounts its contents.
  const height = linkedSignal(() => props.cell.inlineHeight ?? ESTIMATED_ROW_HEIGHT);
  return (
    <MessageSlot
      testID="nsh-inline-message"
      class="w-full"
      style={{ height: height() }}
      messageId={props.cell.id}
      onSizeChange={(event) => {
        if (
          event.messageId !== props.cell.id ||
          !Number.isFinite(event.height) ||
          event.height <= 0
        )
          return;
        props.cell.inlineHeight = event.height;
        height.set(event.height);
      }}
    />
  );
}

function App() {
  const initial: TranscriptPacket = JSON.parse(String(host.params.initial));
  if (!initial.appearance || !initial.order) throw new Error('Missing initial transcript');
  const theme = signal(initial.appearance);
  const cells = signal<Cell[]>([]);
  let byId = new Map<string, Cell>();
  let sequence = 0;
  let list: ListRef | undefined;
  let ready = false;
  const start = initial.initialMessageId ? initial.order.indexOf(initial.initialMessageId) : -1;
  const reading = signal(start >= 0);
  let dragging = false;
  let progress = start < 0 ? 1 : 0;
  let lastProgress = -1;
  let measurement = 0;
  let visible = new Set<string>();
  let imageRows: string[] = [];
  let reasoningRows: string[] = [];

  // Include the list's overscan so a card can be measured before it becomes visible.
  // A jump can recycle many cells at once. Send their final bindings together so React
  // never mounts intermediate assignments or drops a card that only changed position.
  const mounted = new Set<string>();
  let inlineScheduled = false;
  function reportInline() {
    if (inlineScheduled) return;
    inlineScheduled = true;
    requestAnimationFrame(() => {
      inlineScheduled = false;
      post({ kind: 'inline', ids: Array.from(mounted) });
    });
  }
  function bindMessage(id: string) {
    mounted.add(id);
    reportInline();
    return () => {
      mounted.delete(id);
      reportInline();
    };
  }

  // Only the visible portion of history can request thumbnails and expanded previews.
  // A stream can change a row's parts without changing its key or the viewport.
  function reportVisibleContent() {
    const images: string[] = [];
    const reasoning: string[] = [];
    for (const id of visible) {
      const cell = byId.get(id);
      const meta = cell?.row().meta;
      if (meta?.files?.some((file) => file.image)) images.push(id);
      if (cell && meta?.process?.some((step) => step.reasoning) && processExpanded(cell, theme()))
        reasoning.push(id);
    }
    if (sameIds(images, imageRows) && sameIds(reasoning, reasoningRows)) return;
    imageRows = images;
    reasoningRows = reasoning;
    post({ kind: 'visible', images, reasoning });
  }

  // A prepend can race an asynchronous measurement. Interpret the index in its original order.
  async function reportPosition(force = false) {
    if (!ready || !list || (!force && progress === lastProgress)) return;
    const request = ++measurement;
    const order = cells();
    const position = reading() ? await list.measureScrollPosition() : null;
    if (request !== measurement || order !== cells() || (reading() && !position)) return;
    const id = position ? order[position.index]?.id : '';
    if (id === undefined) return;
    lastProgress = progress;
    post({ kind: 'position', id, offset: position?.offset ?? 0, progress });
  }

  function followLatest() {
    list?.scrollToEnd({ animated: false });
    reading.set(false);
    progress = 1;
    void reportPosition(true);
  }

  function acknowledge(scrollTo?: string) {
    const index = scrollTo ? cells().findIndex((cell) => cell.id === scrollTo) : -1;
    if (scrollTo && list && index >= 0) {
      reading.set(true);
      list.scrollToIndex({ index, animated: false });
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
    batch(() => {
      if (packet.appearance) theme.set(packet.appearance);
      for (const { append, keepMeta, ...row } of packet.changes) {
        const cell = byId.get(row.id);
        if (cell) {
          const previous = cell.row();
          const meta = keepMeta ? previous.meta : row.meta;
          if (!meta?.inline && previous.meta?.inline) cell.inlineHeight = undefined;
          cell.row.set({
            ...row,
            text: append ? previous.text + row.text : row.text,
            meta,
          });
        } else {
          if (append || keepMeta) throw new Error('Missing transcript row');
          byId.set(row.id, {
            id: row.id,
            row: signal<TranscriptRow>(row),
            expanded: signal<boolean | undefined>(undefined),
          });
        }
      }
      if (packet.order) {
        const ordered = packet.order.map((id) => {
          const cell = byId.get(id);
          if (!cell) throw new Error('Missing transcript row');
          return cell;
        });
        byId = new Map(ordered.map((cell) => [cell.id, cell]));
        cells.set(ordered);
      }
    });
    sequence = packet.sequence;
    reportVisibleContent();
    if (packet.followSend) followLatest();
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
        contentClass="py-3"
        estimatedItemSize={ESTIMATED_ROW_HEIGHT}
        keyboardDismissMode="on-drag"
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
        onLayout={({ bounds }) => {
          if (bounds.size.height <= 0 || bounds.size.width <= 0) return;
          if (ready) {
            if (!reading() && !dragging) list?.scrollToEnd({ animated: false });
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
          reportVisibleContent();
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
          const max = event.contentSize.height - event.size.height;
          const away = max - event.offset.y > 40;
          const changed = reading() !== away;
          reading.set(away);
          progress =
            max > 0 ? Math.round(Math.min(1, Math.max(0, event.offset.y / max)) * 100) / 100 : 1;
          void reportPosition(changed);
        }}
      >
        {(cell) => (
          <If
            when={cell().row().meta?.inline}
            else={messageRow(cell, theme, post, reportVisibleContent)}
          >
            <InlineMessage cell={cell()} bind={bindMessage} />
          </If>
        )}
      </List>
      <If when={reading()}>
        <View
          class="absolute self-center bottom-3 rounded-full items-center justify-center size-12"
          style={{ backgroundColor: theme().foreground }}
          activeStyle={{ opacity: 0.75 }}
          role="button"
          accessibilityLabel={theme().scrollToBottom}
          onPress={followLatest}
        >
          <Icon name="bottom" color={theme().background} />
        </View>
      </If>
    </View>
  );
}

mount(App);
