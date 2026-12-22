import {
  computed,
  linkedSignal,
  nativeComponent,
  signal,
  Image,
  type Signal,
  Text,
  View,
} from 'nsh';
import { TextView } from 'nsh/base';

import { selectFittingUsageCandidateIndex } from '../../../packages/ui/src/components/message-row/usage-fit';
import type {
  TranscriptAppearance,
  TranscriptButton,
  TranscriptEvent,
  TranscriptToolbar,
  TranscriptRow,
} from '../protocol';
import { Icon } from './icons';

type SlotPart = 'header' | 'translation' | 'row';
export type Cell = {
  id: string;
  row: Signal<TranscriptRow>;
  heights: Partial<Record<SlotPart, number>>;
  expanded: Signal<boolean | undefined>;
};

export function processExpanded(cell: Cell) {
  const row = cell.row();
  return row.pending || (cell.expanded() ?? row.meta?.processExpanded ?? false);
}

const MessageSlot = nativeComponent<
  { messageId: string },
  { sizeChange: { messageId: string; height: number } }
>('cherry.message', {
  props: ['messageId'],
  events: ['sizeChange'],
});

export function InlineMessage(props: { cell: Cell; part: SlotPart; estimate: number }) {
  const key = () => props.part + ':' + props.cell.id;
  // The cell is recycled. Keep the last measurement with the message so returning to a
  // tall card does not collapse it to a placeholder while React remounts its contents.
  const height = linkedSignal(() => props.cell.heights[props.part] ?? props.estimate);
  return (
    <MessageSlot
      testID={props.part === 'row' ? 'nsh-inline-message' : 'nsh-' + props.part}
      class="w-full"
      style={{ height: height() }}
      messageId={key()}
      onSizeChange={(event) => {
        if (event.messageId !== key() || !Number.isFinite(event.height) || event.height <= 0)
          return;
        props.cell.heights[props.part] = event.height;
        height.set(event.height);
      }}
    />
  );
}

function Usage(props: {
  usage: NonNullable<TranscriptToolbar['usage']>;
  theme: TranscriptAppearance;
  onPress: () => void;
}) {
  const width = signal<number | null>(null);
  const widths = signal(new Map<string, number>());
  const candidate = computed(() => {
    const options = props.usage.candidates;
    const index = selectFittingUsageCandidateIndex(width(), options, widths());
    return index === null ? undefined : options[index];
  });
  return (
    <View
      class="min-h-7 flex-1 items-end justify-center"
      onLayout={({ bounds }) => width.set(bounds.size.width)}
    >
      <View class="absolute h-0 w-0 overflow-hidden opacity-0" accessibilityElementsHidden>
        <View class="absolute w-[1000px] items-start">
          <Each of={props.usage.candidates} key={(text) => text}>
            {(text) => (
              <Text
                style={{ fontSize: props.theme.captionSize }}
                onLayout={({ bounds }) => {
                  if (widths().get(text()) === bounds.size.width) return;
                  const current = new Map(widths());
                  for (const key of current.keys())
                    if (!props.usage.candidates.includes(key)) current.delete(key);
                  widths.set(current.set(text(), bounds.size.width));
                }}
              >
                {text()}
              </Text>
            )}
          </Each>
        </View>
      </View>
      <View
        role="button"
        accessibilityLabel={props.usage.accessibilityLabel}
        hitSlop={props.theme.actionHitSlop}
        onPress={props.onPress}
      >
        <If
          when={candidate()}
          else={<Icon name="info" size={props.theme.actionSize} color={props.theme.muted} />}
        >
          <Text
            style={{
              fontSize: props.theme.captionSize,
              color: props.theme.muted,
              numberOfLines: 1,
            }}
          >
            {candidate()}
          </Text>
        </If>
      </View>
    </View>
  );
}

export function messageRow(
  cell: () => Cell,
  theme: Signal<TranscriptAppearance>,
  post: (event: TranscriptEvent) => void,
  onDisclosure: () => void,
) {
  const row = () => cell().row();
  const user = computed(() => row().role === 'user');
  const meta = computed(() => row().meta);
  const buttonColor = (tone: TranscriptButton['tone']) =>
    tone === 'default' ? theme().foreground : theme()[tone ?? 'muted'];
  const toolbar = computed(() => row().toolbar);
  const expanded = computed(() => processExpanded(cell()));
  const body = computed(() => ({
    fontSize: theme().fontSize,
    lineHeight: theme().lineHeight,
    color: theme().foreground,
  }));
  const caption = computed(() => ({ color: theme().muted, fontSize: theme().captionSize }));
  const link = computed(() => ({ color: theme().link, fontSize: theme().captionSize }));
  const labels = () => theme().labels;
  let selected: { id: string; text: string } | undefined;
  const selectionMenu = computed(() => {
    const label = labels().quote;
    return label
      ? [
          {
            label,
            onSelect: () => {
              if (selected?.id === row().id && selected.text) {
                post({ kind: 'quote', id: row().id, value: selected.text });
              }
            },
          },
        ]
      : [];
  });
  const onSelect = ({ text }: { text: string }) => {
    selected = text ? { id: row().id, text } : undefined;
  };
  const openDetails = () => post({ kind: 'details', id: row().id });

  return (
    <View
      style={{
        paddingVertical: user() ? theme().userPadding : theme().assistantPadding,
        gap: user() ? 4 : 10,
      }}
    >
      <If when={meta()?.time}>
        <Text class="self-center py-2" style={caption()}>
          {meta()?.time}
        </Text>
      </If>
      <If when={!user()}>
        <InlineMessage cell={cell()} part="header" estimate={theme().authorSize} />
      </If>
      <View
        class="gap-1"
        style={{
          paddingHorizontal: theme().rowPadding,
          alignItems: user() ? 'flex-end' : 'stretch',
        }}
      >
        <If when={meta()?.processTitle}>
          <View class="gap-1">
            <View
              role="button"
              accessibilityState={{ expanded: expanded() }}
              activeStyle={{ opacity: 0.65 }}
              class="min-h-11 flex-row items-center gap-1"
              onPress={() => {
                if (row().pending) return;
                cell().expanded.set(!expanded());
                onDisclosure();
              }}
            >
              <Text class="shrink font-medium" style={caption()}>
                {meta()?.processTitle}
              </Text>
              <Icon name={expanded() ? 'collapse' : 'expand'} color={theme().muted} />
            </View>
            <If when={expanded()}>
              <View class="pl-3 gap-1 border-l" style={{ borderColor: theme().secondary }}>
                <Each of={meta()?.process ?? []} key={(step) => step.index}>
                  {(step) => (
                    <View
                      class="min-h-11 justify-center gap-1 py-1"
                      activeStyle={{ opacity: 0.65 }}
                      role="button"
                      onPress={() => post({ kind: 'step', id: row().id, index: step().index })}
                    >
                      <View class="flex-row items-center gap-1">
                        <Text
                          class="flex-1"
                          style={{ ...caption(), color: theme().foreground, numberOfLines: 2 }}
                        >
                          {step().label}
                        </Text>
                        <If when={step().status}>
                          <Text style={caption()}>{step().status}</Text>
                        </If>
                        <Icon name="next" color={theme().muted} />
                      </View>
                      <If when={step().preview}>
                        <Text style={{ ...caption(), numberOfLines: 5 }}>{step().preview}</Text>
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
        <If when={row().status}>
          <Text
            style={{ ...caption(), color: meta()?.failed ? theme().destructive : theme().muted }}
          >
            {row().status}
          </Text>
        </If>
        <Each of={meta()?.files ?? []} key={(file) => file.index}>
          {(file) => (
            <View
              class="flex-row items-center gap-2 rounded-xl px-3 py-2 min-h-12 max-w-[88%]"
              style={{ backgroundColor: theme().secondary }}
              activeStyle={{ opacity: 0.65 }}
              role="button"
              onPress={() => post({ kind: 'file', id: row().id, index: file().index })}
            >
              <If when={file().image} else={<Icon name="file" color={theme().muted} />}>
                <View class="size-16 items-center justify-center overflow-hidden rounded-lg">
                  <If when={file().thumbnail} else={<Icon name="image" color={theme().muted} />}>
                    {(src) => (
                      <Image class="size-16" src={src()} style={{ objectFit: 'contain' }} />
                    )}
                  </If>
                </View>
              </If>
              <Text
                class="shrink"
                style={{
                  ...caption(),
                  color: theme().foreground,
                  numberOfLines: 1,
                  textOverflow: 'ellipsis-middle',
                }}
              >
                {file().label}
              </Text>
              <Icon name="next" color={theme().muted} />
            </View>
          )}
        </Each>
        <If when={row().text}>
          <If
            when={user()}
            else={
              <View selectable selectionMenu={selectionMenu()} onSelectionChange={onSelect}>
                <TextView
                  markdown={row().text}
                  options={{
                    streaming: row().pending,
                    html: false,
                    images: false,
                    preserveLineBreaks: true,
                  }}
                  links="report"
                  onLinkPress={({ url }) => post({ kind: 'link', id: row().id, value: url })}
                  codeBlockActions={[{ id: 'copy-code', label: labels().copy }]}
                  renderCodeBlockAction={() => <Icon name="copy" color={theme().muted} />}
                  onCodeBlockAction={({ id, code }) => {
                    if (id === 'copy-code') post({ kind: 'code', id: row().id, value: code.code });
                  }}
                  contextMenu={[]}
                  selectable
                  styles={{
                    root: body(),
                    link: { color: theme().link },
                    code: { backgroundColor: theme().secondary },
                    codeBlock: { backgroundColor: theme().secondary },
                    tableHead: { backgroundColor: theme().secondary },
                  }}
                />
              </View>
            }
          >
            <View
              selectable
              class="rounded-3xl px-4 py-2.5 max-w-[88%]"
              style={{ backgroundColor: theme().bubble }}
            >
              <Text style={body()}>{row().text}</Text>
            </View>
          </If>
        </If>
        <If when={meta()?.sources}>
          <View
            class="self-start min-h-11 flex-row items-center gap-1"
            role="button"
            activeStyle={{ opacity: 0.65 }}
            onPress={() => post({ kind: 'sources', id: row().id })}
          >
            <Text style={link()}>{meta()?.sources}</Text>
            <Icon name="next" color={theme().link} />
          </View>
        </If>
        <If when={row().details}>
          <View
            class="min-h-11 justify-center"
            role="button"
            onPress={openDetails}
            activeStyle={{ opacity: 0.65 }}
          >
            <Text class="font-medium" style={link()}>
              {theme().showDetails}
            </Text>
          </View>
        </If>
      </View>
      {/* Reserve the settled footer during the first round trip for mounted controls. */}
      <If when={!row().pending && (!toolbar() || toolbar()?.buttons.length || toolbar()?.usage)}>
        <View
          class="min-h-7 flex-row items-center gap-2"
          style={{
            paddingHorizontal: theme().rowPadding,
            justifyContent: user() ? 'flex-end' : 'flex-start',
          }}
        >
          <View class="flex-row items-center gap-1">
            <Each of={toolbar()?.buttons ?? []} key={(action) => action.id}>
              {(action) => (
                <View
                  testID={'nsh-action-' + action().id}
                  class="items-center justify-center rounded-full"
                  role="button"
                  accessibilityLabel={action().label}
                  accessibilityState={{ disabled: !!action().disabled, busy: !!action().busy }}
                  style={{ padding: theme().actionPadding, opacity: action().disabled ? 0.4 : 1 }}
                  hitSlop={theme().actionHitSlop}
                  activeStyle={{ opacity: 0.6 }}
                  onPress={() => {
                    if (!action().disabled)
                      post({ kind: 'toolbar', id: row().id, value: action().id });
                  }}
                >
                  <Icon
                    name={action().icon}
                    size={theme().actionSize}
                    color={buttonColor(action().tone)}
                  />
                </View>
              )}
            </Each>
          </View>
          <If when={toolbar()?.usage}>
            {(usage) => (
              <Usage
                usage={usage()}
                theme={theme()}
                onPress={() => post({ kind: 'toolbar', id: row().id, value: 'usage' })}
              />
            )}
          </If>
        </View>
      </If>
      <If when={toolbar()?.translation}>
        <InlineMessage cell={cell()} part="translation" estimate={80} />
      </If>
      <If when={row().footer}>
        <Text style={{ ...caption(), paddingHorizontal: theme().rowPadding }}>{row().footer}</Text>
      </If>
    </View>
  );
}
