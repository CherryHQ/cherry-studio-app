import { computed, effect, Image, type Signal, Text, View } from 'nsh';
import { Menu, MenuItem } from 'nsh/base';

import {
  MESSAGE_ROW_HORIZONTAL_PADDING,
  MESSAGE_ROW_VERTICAL_PADDING,
} from '../../../packages/ui/src/components/transcript-list/list-metrics';
import { avatarMetrics } from '../../../packages/ui/src/layout/avatar-metrics';
import type {
  TranscriptAppearance,
  TranscriptButton,
  TranscriptEvent,
  TranscriptUpdate,
  TranscriptPartUpdate,
} from '../protocol';
import { Activity } from './activity';
import { Icon } from './icons';
import { PartView } from './partView';
import { Prose } from './prose';

export type Cell = {
  id: string;
  key: string;
  update: Signal<TranscriptUpdate | undefined>;
  parts: Signal<Map<string, TranscriptPartUpdate>>;
};

export function MessageCell(props: {
  cell: Cell;
  theme: TranscriptAppearance;
  bind: (cell: Cell) => () => void;
  post: (event: TranscriptEvent) => void;
}) {
  effect(() => props.bind(props.cell));
  const theme = () => props.theme;
  const body = computed(() => ({
    fontSize: theme().fontSize,
    lineHeight: theme().lineHeight,
    color: theme().foreground,
  }));
  const caption = computed(() => ({
    color: theme().muted,
    fontSize: theme().captionSize,
    lineHeight: theme().captionHeight,
  }));
  const compact = computed(() => ({
    fontSize: theme().compactSize,
    lineHeight: theme().compactHeight,
  }));
  const part = (name: string) => props.cell.parts().get(name)?.part;
  const invoke = (action: string) => {
    const update = props.cell.update();
    if (update) props.post({ kind: 'action', id: update.id, revision: update.revision, action });
  };
  return (
    <View testID={'nsh-message-' + props.cell.id}>
      <If when={props.cell.update()} else={<View class="h-[180px]" />}>
        {(update) => {
          const row = () => update().row;
          const user = () => row().role === 'user';
          return (
            <View
              class="w-full"
              style={{
                paddingVertical: MESSAGE_ROW_VERTICAL_PADDING[row().role],
                paddingHorizontal: MESSAGE_ROW_HORIZONTAL_PADDING,
                paddingLeft: row().selection
                  ? MESSAGE_ROW_HORIZONTAL_PADDING + 26
                  : MESSAGE_ROW_HORIZONTAL_PADDING,
                gap: user() ? 4 : 10,
                alignItems: user() ? 'flex-end' : 'stretch',
                backgroundColor: row().selection?.selected ? theme().secondary : 'transparent',
              }}
            >
              <If when={row().editing === 'continuation'}>
                <View
                  class="absolute top-0 bottom-0 left-2"
                  style={{ width: 1, backgroundColor: theme().border }}
                />
              </If>
              <If when={row().editingLabel}>
                <Text style={caption()} class="self-start">
                  {row().editingLabel}
                </Text>
              </If>
              <If when={row().time}>
                <Text class="self-center" style={caption()}>
                  {row().time}
                </Text>
              </If>
              <If when={row().author}>
                <View class="flex-row items-center gap-2" testID="nsh-author">
                  <View
                    class="items-center justify-center shrink-0"
                    style={{ width: avatarMetrics.author, height: avatarMetrics.author }}
                  >
                    <If
                      when={part('author')?.thumbnail}
                      else={
                        <Text style={body()} class="line-clamp-1">
                          {part('author')?.label}
                        </Text>
                      }
                    >
                      {(src) => (
                        <Image
                          testID="nsh-avatar"
                          src={src()}
                          style={{
                            width: avatarMetrics.author,
                            height: avatarMetrics.author,
                            objectFit: 'contain',
                          }}
                        />
                      )}
                    </If>
                  </View>
                  <View class="flex-row items-center flex-1 min-w-0 gap-1.5">
                    <Text
                      class={row().selection ? 'font-medium shrink' : 'font-semibold shrink'}
                      style={{ ...compact(), color: theme().foreground }}
                    >
                      {row().author}
                    </Text>
                    <If when={row().model}>
                      <If when={part('model')?.thumbnail}>
                        {(src) => (
                          <View
                            class="shrink-0 rounded-md items-center justify-center overflow-hidden"
                            style={{
                              width: avatarMetrics.attribution,
                              height: avatarMetrics.attribution,
                              borderWidth: 1,
                              borderColor: theme().border,
                              backgroundColor: theme().surface,
                            }}
                          >
                            <Image
                              testID="nsh-model"
                              src={src()}
                              style={{
                                width: avatarMetrics.attribution - 2,
                                height: avatarMetrics.attribution - 2,
                                objectFit: 'contain',
                              }}
                            />
                          </View>
                        )}
                      </If>
                      <Text
                        class="shrink min-w-0 line-clamp-1"
                        style={{ ...compact(), color: theme().tertiary }}
                      >
                        {row().model}
                      </Text>
                    </If>
                  </View>
                </View>
              </If>
              <If when={user() ? undefined : row().page}>
                {(page) => <PageControls page={page()} theme={theme()} invoke={invoke} />}
              </If>
              <If when={row().role === 'system' && !!row().text}>
                <Text class="self-center" style={caption()} onPress={() => invoke('source')}>
                  {row().text}
                </Text>
              </If>
              <Each of={row().notices ?? []} key="index">
                {(notice) => (
                  <View class="flex-row items-center gap-2 min-h-8">
                    <View class="flex-1" style={{ height: 1, backgroundColor: theme().border }} />
                    <If when={notice()}>
                      <Text class="shrink" style={caption()}>
                        {notice()}
                      </Text>
                    </If>
                    <View class="flex-1" style={{ height: 1, backgroundColor: theme().border }} />
                  </View>
                )}
              </Each>
              <If when={user() && row().files?.length}>
                <View class="flex-row flex-wrap justify-end gap-2 max-w-[88%] pb-1">
                  <Each of={row().files ?? []}>
                    {(file, i) => (
                      <PartView
                        name={'file:' + i()}
                        fallback={file()}
                        cell={props.cell}
                        theme={theme()}
                        post={props.post}
                      />
                    )}
                  </Each>
                </View>
              </If>
              <Each of={row().attachmentNotices ?? []} key="index">
                {(notice) => (
                  <View class="flex-row items-start max-w-[88%] gap-1.5 pb-1">
                    <If when={notice().tone === 'warning'}>
                      <View class="mt-0.5">
                        <Icon name="error" size={14} color={theme().warning} />
                      </View>
                    </If>
                    <Text
                      class="shrink"
                      style={{
                        ...caption(),
                        textAlign: notice().tone === 'warning' ? 'left' : 'right',
                      }}
                    >
                      {notice().text}
                    </Text>
                  </View>
                )}
              </Each>
              <If when={user() && !!row().text}>
                <View
                  selectable
                  class="rounded-3xl px-4 py-2.5"
                  style={{
                    maxWidth: row().selection ? '86%' : '88%',
                    backgroundColor:
                      row().editing === 'continuation' ? 'transparent' : theme().bubble,
                    borderColor: theme().selected,
                    borderWidth: row().editing === 'question' ? 1.5 : 0,
                  }}
                >
                  <Text testID="nsh-question" style={body()}>
                    {row().text}
                  </Text>
                </View>
              </If>
              <If when={row().quote}>
                <View
                  class="max-w-[88%] mt-1 rounded-lg px-2.5 py-1.5"
                  style={{ backgroundColor: theme().secondary }}
                  onPress={() => invoke('quote')}
                >
                  <Text class="line-clamp-2" style={caption()}>
                    {row().quote}
                  </Text>
                </View>
              </If>
              <If when={row().role === 'assistant'}>
                <View class="gap-4">
                  <If when={row().process}>
                    <Activity name="process" cell={props.cell} theme={theme()} post={props.post} />
                  </If>
                  <Each key="index" of={row().sections ?? (row().text ? [row().text] : [])}>
                    {(section) => {
                      const block = () => {
                        const item = section();
                        return typeof item === 'string' ? undefined : item;
                      };
                      return (
                        <If
                          when={block()}
                          else={
                            <Prose
                              testID="nsh-answer"
                              text={String(section())}
                              theme={theme()}
                              pending={row().pending}
                            />
                          }
                        >
                          {(item) => (
                            <If
                              when={item().key === 'sources' || item().key.startsWith('activity:')}
                              else={
                                <PartView
                                  name={item().key}
                                  fallback={item().fallback}
                                  cell={props.cell}
                                  theme={theme()}
                                  post={props.post}
                                />
                              }
                            >
                              <Activity
                                name={item().key}
                                cell={props.cell}
                                theme={theme()}
                                post={props.post}
                              />
                            </If>
                          )}
                        </If>
                      );
                    }}
                  </Each>
                  <If when={row().sources && !row().sections}>
                    <Activity name="sources" cell={props.cell} theme={theme()} post={props.post} />
                  </If>
                  <Each of={row().sections ? [] : row().files}>
                    {(file, i) => (
                      <PartView
                        name={'file:' + i()}
                        fallback={file()}
                        cell={props.cell}
                        theme={theme()}
                        post={props.post}
                      />
                    )}
                  </Each>
                </View>
              </If>
              <If when={row().failed}>
                <Activity
                  name="failure"
                  fallback={row().status}
                  cell={props.cell}
                  theme={theme()}
                  post={props.post}
                />
              </If>
              <If when={row().status && !row().failed}>
                <View class="flex-row items-center gap-2 min-h-10">
                  <If when={row().waiting}>
                    <View
                      class="flex-row gap-1 p-0.5"
                      role="progressbar"
                      accessibilityState={{ busy: true }}
                      accessibilityLabel={row().status}
                    >
                      <Each of={[1, 2, 3]}>
                        {() => (
                          <View
                            class="size-1 rounded-full"
                            style={{ backgroundColor: theme().muted }}
                          />
                        )}
                      </Each>
                    </View>
                  </If>
                  <If when={!row().waiting || row().showReason || part('input')}>
                    <Text class="shrink" style={{ ...compact(), color: theme().muted }}>
                      {part('input')?.label ?? row().status}
                    </Text>
                  </If>
                </View>
              </If>
              <If
                when={
                  !row().selection &&
                  ((user() && !!row().page) ||
                    row().buttons?.length ||
                    row().more ||
                    !!part('usage'))
                }
              >
                <View class="flex-row items-center gap-1 min-h-7">
                  <If when={user() ? row().page : undefined}>
                    {(page) => <PageControls page={page()} theme={theme()} invoke={invoke} />}
                  </If>
                  <Each of={row().buttons ?? []} key={(button) => button.id}>
                    {(button) => <Action button={button()} theme={theme()} invoke={invoke} />}
                  </Each>
                  <If when={row().more}>
                    {(more) => (
                      <ActionMenu more={more()} icon="more" theme={theme()} invoke={invoke} />
                    )}
                  </If>
                  <If when={part('usage')}>
                    <View class="flex-1 min-w-0">
                      <Activity name="usage" cell={props.cell} theme={theme()} post={props.post} />
                    </View>
                  </If>
                </View>
              </If>
              <If when={row().translation}>
                {(translation) => (
                  <View class="gap-2">
                    <View style={{ height: 1, backgroundColor: theme().border }} />
                    <If when={translation().text}>
                      <Prose
                        text={translation().text}
                        pending={translation().running}
                        theme={theme()}
                      />
                    </If>
                    <If when={translation().notice}>
                      <Text style={caption()}>{translation().notice}</Text>
                    </If>
                    <View class="flex-row items-center gap-1 min-h-7">
                      <If when={translation().action}>
                        {(action) => <Action button={action()} theme={theme()} invoke={invoke} />}
                      </If>
                      <ActionMenu
                        more={translation().language}
                        icon="translate"
                        theme={theme()}
                        invoke={invoke}
                      />
                      <Action button={translation().hide} theme={theme()} invoke={invoke} />
                    </View>
                  </View>
                )}
              </If>
              <If when={row().subscription}>
                {(prompt) => (
                  <View class="flex-row items-center gap-2 flex-wrap">
                    <Text style={caption()}>{prompt().notice}</Text>
                    <View
                      class="px-3 py-1.5 rounded-full"
                      style={{ backgroundColor: theme().secondary }}
                      role="button"
                      onPress={() => invoke('subscription')}
                    >
                      <Text style={{ ...caption(), color: theme().foreground }}>
                        {prompt().label}
                      </Text>
                    </View>
                  </View>
                )}
              </If>
              <If when={row().disclaimer}>
                <Text style={{ ...caption(), color: theme().tertiary }}>{row().disclaimer}</Text>
              </If>
              <If when={row().selection}>
                {(selection) => (
                  <View
                    role="checkbox"
                    accessibilityLabel={selection().label}
                    accessibilityState={{
                      checked: selection().selected,
                      disabled: selection().disabled,
                    }}
                    class="absolute inset-0 items-start justify-center pl-3"
                    onPress={() => {
                      if (!selection().disabled) invoke('select');
                    }}
                  >
                    <View
                      class="size-5 rounded-full items-center justify-center"
                      style={{
                        borderWidth: 1.5,
                        borderColor: selection().selected ? theme().primary : theme().border,
                        opacity: selection().disabled ? 0.45 : 1,
                      }}
                    >
                      <If when={selection().selected}>
                        <Icon name="check" size={14} color={theme().primary} />
                      </If>
                    </View>
                  </View>
                )}
              </If>
            </View>
          );
        }}
      </If>
    </View>
  );
}

function PageControls(props: {
  page: NonNullable<TranscriptUpdate['row']['page']>;
  theme: TranscriptAppearance;
  invoke: (id: string) => void;
}) {
  const page = () => props.page;
  return (
    <View class="flex-row items-center gap-1">
      <View
        class="size-7 items-center justify-center"
        role="button"
        accessibilityLabel={page().previousLabel}
        accessibilityState={{ disabled: !page().hasPrevious }}
        style={{ opacity: page().hasPrevious ? 1 : 0.4 }}
        hitSlop={6}
        onPress={() => {
          if (page().hasPrevious) props.invoke('previous');
        }}
      >
        <Icon name="left" color={props.theme.muted} size={props.theme.glyphSize} />
      </View>
      <Text
        accessibilityLabel={page().pageLabel}
        style={{ fontSize: props.theme.captionSize, color: props.theme.muted }}
      >
        {page().countLabel}
      </Text>
      <View
        class="size-7 items-center justify-center"
        role="button"
        accessibilityLabel={page().nextLabel}
        accessibilityState={{ disabled: !page().hasNext }}
        style={{ opacity: page().hasNext ? 1 : 0.4 }}
        hitSlop={6}
        onPress={() => {
          if (page().hasNext) props.invoke('next');
        }}
      >
        <Icon name="right" color={props.theme.muted} size={props.theme.glyphSize} />
      </View>
    </View>
  );
}

type Actions = { theme: TranscriptAppearance; invoke: (id: string) => void };
function Action(props: Actions & { button: TranscriptButton }) {
  const theme = () => props.theme;
  const invoke = props.invoke;
  const button = () => props.button;
  const color = (tone: TranscriptButton['tone']) =>
    tone === 'default' ? theme().foreground : theme()[tone ?? 'muted'];
  return (
    <View
      role="button"
      testID={'nsh-action-' + button().id}
      accessibilityLabel={button().label}
      accessibilityState={{ disabled: button().disabled, busy: button().busy }}
      class="size-7 items-center justify-center"
      style={{ opacity: button().disabled ? 0.45 : 1 }}
      hitSlop={6}
      onPress={() => {
        if (!button().disabled) invoke(button().id);
      }}
    >
      <Icon name={button().icon} color={color(button().tone)} size={theme().glyphSize} />
    </View>
  );
}

function ActionMenu(
  props: Actions & {
    more: NonNullable<TranscriptUpdate['row']['more']>;
    icon: 'more' | 'translate';
  },
) {
  const theme = () => props.theme;
  const invoke = props.invoke;
  const more = () => props.more;
  return (
    <Menu
      presentation="popover"
      accessibilityLabel={more().label}
      trigger={
        <View class="size-7 items-center justify-center" testID={'nsh-action-' + props.icon}>
          <Icon name={props.icon} color={theme().muted} size={theme().glyphSize} />
        </View>
      }
    >
      <Each of={more().items} key={(item) => item.id}>
        {(item) => (
          <MenuItem
            disabled={item().disabled}
            checked={item().checked}
            destructive={item().destructive}
            onSelect={() => invoke(item().id)}
          >
            <Text
              style={{
                color: item().destructive ? theme().destructive : theme().foreground,
              }}
            >
              {item().label}
            </Text>
          </MenuItem>
        )}
      </Each>
    </Menu>
  );
}
