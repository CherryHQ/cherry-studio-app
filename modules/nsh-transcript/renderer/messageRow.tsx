import { computed, effect, Image, type Signal, Text, View } from 'nsh';
import { Menu, MenuItem, TextView } from 'nsh/base';

import {
  MESSAGE_ROW_HORIZONTAL_PADDING,
  MESSAGE_ROW_VERTICAL_PADDING,
} from '../../../packages/ui/src/components/transcript-list/list-metrics';
import type {
  TranscriptAppearance,
  TranscriptButton,
  TranscriptEvent,
  TranscriptUpdate,
  TranscriptPartUpdate,
} from '../protocol';
import { Icon } from './icons';
import { PartView } from './partView';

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
  const caption = computed(() => ({ color: theme().muted, fontSize: theme().captionSize }));
  const color = (tone: TranscriptButton['tone']) =>
    tone === 'default' ? theme().foreground : theme()[tone ?? 'muted'];
  // Model-authored URLs never grant network or filesystem access. Managed files
  // are supplied separately through the host's existing preview service.
  const inlineImage = (image: { src: string; alt?: string }) =>
    /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(image.src) ? (
      <Image
        src={image.src}
        testID="nsh-inline-image"
        accessibilityLabel={image.alt}
        style={{ width: '100%', maxHeight: 320, objectFit: 'contain' }}
      />
    ) : (
      <Text style={caption()}>{image.alt ?? ''}</Text>
    );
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
                gap: user() ? 4 : 10,
                alignItems: user() ? 'flex-end' : 'stretch',
                backgroundColor: row().selection?.selected ? theme().secondary : 'transparent',
              }}
            >
              <If when={row().time}>
                <Text class="self-center" style={caption()}>
                  {row().time}
                </Text>
              </If>
              <If when={row().author}>
                <View class="flex-row items-center gap-2">
                  <Text class="font-medium shrink" style={{ color: theme().foreground }}>
                    {row().author}
                  </Text>
                  <If when={row().model}>
                    <Text class="shrink" style={caption()}>
                      {row().model}
                    </Text>
                  </If>
                </View>
              </If>
              <If when={row().role === 'system' && !!row().text}>
                <Text class="self-center" style={caption()} onPress={() => invoke('source')}>
                  {row().text}
                </Text>
              </If>
              <Each of={row().steps ?? []}>
                {(step) => <Text style={caption()}>{step()}</Text>}
              </Each>
              <If when={user() && row().files?.length}>
                <View class="flex-row flex-wrap justify-end gap-2">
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
              <If when={user() && !!row().text}>
                <View
                  selectable
                  class="rounded-3xl px-4 py-2.5 max-w-[88%]"
                  style={{ backgroundColor: theme().bubble }}
                >
                  <Text testID="nsh-question" style={body()}>
                    {row().text}
                  </Text>
                </View>
              </If>
              <If when={row().quote}>
                <Text class="max-w-[88%]" style={caption()} onPress={() => invoke('quote')}>
                  {row().quote}
                </Text>
              </If>
              <If when={row().role === 'assistant'}>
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
                          <TextView
                            testID="nsh-answer"
                            markdown={String(section())}
                            options={{
                              streaming: row().pending,
                              images: true,
                              preserveLineBreaks: true,
                            }}
                            renderImage={inlineImage}
                            links="report"
                            selectable
                            styles={{
                              root: body(),
                              link: { color: theme().primary },
                              code: { backgroundColor: theme().secondary },
                              codeBlock: { backgroundColor: theme().secondary },
                              tableHead: { backgroundColor: theme().secondary },
                            }}
                          />
                        }
                      >
                        {(item) => (
                          <PartView
                            name={item().key}
                            fallback={item().fallback}
                            cell={props.cell}
                            theme={theme()}
                            post={props.post}
                          />
                        )}
                      </If>
                    );
                  }}
                </Each>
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
              </If>
              <If when={row().status}>
                <Text
                  style={{
                    ...caption(),
                    color: row().failed ? theme().destructive : theme().muted,
                  }}
                >
                  {row().status}
                </Text>
              </If>
              <If when={row().translation}>
                <TextView
                  markdown={row().translation}
                  selectable
                  links="report"
                  renderImage={inlineImage}
                  styles={{ root: body() }}
                />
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
                    class="absolute inset-0 items-start justify-center pl-1"
                    onPress={() => {
                      if (!selection().disabled) invoke('select');
                    }}
                  >
                    <If when={selection().selected}>
                      <Icon name="check" color={theme().primary} />
                    </If>
                  </View>
                )}
              </If>
              <If when={row().buttons?.length || row().more}>
                <View class="flex-row items-center gap-1">
                  <Each of={row().buttons ?? []} key={(button) => button.id}>
                    {(button) => (
                      <View
                        role="button"
                        testID={'nsh-action-' + button().id}
                        accessibilityLabel={button().label}
                        accessibilityState={{ disabled: button().disabled, busy: button().busy }}
                        class="p-1.5"
                        style={{ opacity: button().disabled ? 0.45 : 1 }}
                        hitSlop={6}
                        onPress={() => {
                          if (!button().disabled) invoke(button().id);
                        }}
                      >
                        <Icon
                          name={button().icon}
                          color={color(button().tone)}
                          size={theme().glyphSize}
                        />
                      </View>
                    )}
                  </Each>
                  <If when={row().more}>
                    {(more) => (
                      <Menu
                        presentation="popover"
                        accessibilityLabel={more().label}
                        trigger={
                          <View class="p-1.5" testID="nsh-action-more">
                            <Icon name="more" color={theme().muted} size={theme().glyphSize} />
                          </View>
                        }
                      >
                        <Each of={more().items} key={(item) => item.id}>
                          {(item) => (
                            <MenuItem
                              disabled={item().disabled}
                              destructive={item().destructive}
                              onSelect={() => invoke(item().id)}
                            >
                              <Text
                                style={{
                                  color: item().destructive
                                    ? theme().destructive
                                    : theme().foreground,
                                }}
                              >
                                {item().label}
                              </Text>
                            </MenuItem>
                          )}
                        </Each>
                      </Menu>
                    )}
                  </If>
                </View>
              </If>
              <If when={row().disclaimer}>
                <Text style={caption()}>{row().disclaimer}</Text>
              </If>
            </View>
          );
        }}
      </If>
    </View>
  );
}
