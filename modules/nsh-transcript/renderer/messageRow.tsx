import { computed, Image, type Signal, Text, View } from 'nsh';
import { TextView } from 'nsh/base';

import type { TranscriptAction, TranscriptAppearance, TranscriptRow } from '../protocol';
import { Icon, type IconName } from './icons';

export type Cell = {
  id: string;
  row: Signal<TranscriptRow>;
  inlineHeight?: number;
  expanded: Signal<boolean | undefined>;
};

export function processExpanded(cell: Cell, theme: TranscriptAppearance) {
  const row = cell.row();
  return cell.expanded() ?? (row.pending || row.meta?.failed === true || !theme.autoCollapse);
}

function ToolbarButton(props: {
  name: IconName;
  color: string;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View
      class="size-11 items-center justify-center rounded-full"
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      style={{ opacity: props.disabled ? 0.4 : 1 }}
      activeStyle={{ opacity: 0.6 }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
    >
      <Icon name={props.name} color={props.color} />
    </View>
  );
}

export function messageRow(
  cell: () => Cell,
  theme: Signal<TranscriptAppearance>,
  post: (event: TranscriptAction) => void,
  onDisclosure: () => void,
) {
  const row = () => cell().row();
  const user = computed(() => row().role === 'user');
  const meta = computed(() => row().meta);
  const branch = computed(() => meta()?.branch);
  const translated = computed(() => meta()?.translation);
  const expanded = computed(() => processExpanded(cell(), theme()));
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
    <View class="px-4 py-2 gap-1" style={{ alignItems: user() ? 'flex-end' : 'stretch' }}>
      <If when={meta()?.time}>
        <Text class="self-center py-2" style={caption()}>
          {meta()?.time}
        </Text>
      </If>
      <If when={!user()}>
        <View class="flex-row items-center gap-2 pb-1">
          <View
            class="size-7 rounded-full overflow-hidden items-center justify-center"
            style={{ backgroundColor: theme().secondary }}
          >
            <If
              when={theme().avatar?.startsWith('data:image/')}
              else={
                <Text
                  class="font-semibold"
                  style={{ color: theme().foreground, fontSize: theme().fontSize }}
                >
                  {theme().avatar || Array.from(theme().assistant)[0]}
                </Text>
              }
            >
              <Image class="size-7" src={theme().avatar!} />
            </If>
          </View>
          <Text
            class="font-semibold shrink"
            style={{ color: theme().foreground, fontSize: theme().fontSize, numberOfLines: 1 }}
          >
            {theme().assistant}
          </Text>
          <If when={meta()?.model}>
            <Text class="shrink" style={{ ...caption(), numberOfLines: 1 }}>
              {meta()?.model}
            </Text>
          </If>
        </View>
      </If>
      <If when={meta()?.quote}>
        <View
          class="max-w-[88%] px-3 py-2 rounded-lg"
          style={{ backgroundColor: theme().secondary }}
          role="button"
          onPress={() => post({ kind: 'openQuote', id: row().id })}
        >
          <Text style={{ ...caption(), numberOfLines: 2 }}>{meta()?.quote}</Text>
        </View>
      </If>
      <If when={meta()?.processTitle}>
        <View class="gap-1">
          <View
            role="button"
            accessibilityState={{ expanded: expanded() }}
            activeStyle={{ opacity: 0.65 }}
            class="min-h-11 flex-row items-center gap-1"
            onPress={() => {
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
        <Text style={{ ...caption(), color: meta()?.failed ? theme().destructive : theme().muted }}>
          {row().status}
        </Text>
      </If>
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
      <Each of={meta()?.files ?? []} key={(file) => file.index}>
        {(file) => (
          <View
            class="flex-row items-center gap-2 rounded-xl px-3 py-2 min-h-12 max-w-[92%]"
            style={{ backgroundColor: theme().secondary }}
            activeStyle={{ opacity: 0.65 }}
            role="button"
            onPress={() => post({ kind: 'file', id: row().id, index: file().index })}
          >
            <If when={file().image} else={<Icon name="file" color={theme().muted} />}>
              <View class="size-16 items-center justify-center overflow-hidden rounded-lg">
                <If when={file().thumbnail} else={<Icon name="image" color={theme().muted} />}>
                  {(src) => <Image class="size-16" src={src()} style={{ objectFit: 'contain' }} />}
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
      <If when={translated()}>
        <View
          class="min-h-11 flex-row items-center gap-1"
          role="button"
          accessibilityState={{ expanded: !!translated()?.visible }}
          onPress={() => post({ kind: 'translation', id: row().id })}
        >
          <Text style={link()}>{translated()?.title}</Text>
          <Icon name={translated()?.visible ? 'collapse' : 'expand'} color={theme().link} />
        </View>
        <If when={translated()?.visible && translated()?.text}>
          <TextView
            markdown={translated()?.text ?? ''}
            selectable
            links="report"
            contextMenu={[]}
            options={{ html: false, images: false, preserveLineBreaks: true }}
            onLinkPress={({ url }) => post({ kind: 'link', id: row().id, value: url })}
            styles={{ root: body(), link: { color: theme().link } }}
          />
        </If>
      </If>
      <If when={translated()?.feedback}>
        <Text style={caption()}>{translated()?.feedback}</Text>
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
      <If when={branch() || !row().pending}>
        <View
          class="flex-row items-center flex-wrap"
          style={{ justifyContent: user() ? 'flex-end' : 'flex-start' }}
        >
          <If when={branch()}>
            {(page) => (
              <View class="flex-row items-center">
                <ToolbarButton
                  name="previous"
                  color={theme().muted}
                  label={user() ? labels().previousQuestion : labels().previous}
                  disabled={page().index === 0}
                  onPress={() => post({ kind: 'previous', id: row().id })}
                />
                <Text style={caption()}>
                  {page().index + 1} / {page().count}
                </Text>
                <ToolbarButton
                  name="next"
                  color={theme().muted}
                  label={user() ? labels().nextQuestion : labels().next}
                  disabled={page().index + 1 >= page().count}
                  onPress={() => post({ kind: 'next', id: row().id })}
                />
              </View>
            )}
          </If>
          <If when={!row().pending}>
            <If when={row().text}>
              <ToolbarButton
                name="copy"
                color={theme().muted}
                label={labels().copy}
                onPress={() => post({ kind: 'copy', id: row().id })}
              />
            </If>
            <If when={meta()?.canRetry}>
              <ToolbarButton
                name="retry"
                color={theme().muted}
                disabled={theme().busy}
                label={row().status ? labels().retry : labels().regenerate}
                onPress={() => post({ kind: 'retry', id: row().id })}
              />
            </If>
            <ToolbarButton
              name="more"
              color={theme().muted}
              label={labels().more}
              onPress={() => post({ kind: 'more', id: row().id })}
            />
          </If>
        </View>
      </If>
      <If when={row().footer}>
        <Text style={caption()}>{row().footer}</Text>
      </If>
    </View>
  );
}
