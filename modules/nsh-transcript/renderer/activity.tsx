import { computed, Text, View } from 'nsh';
import { Collapsible } from 'nsh/base';

import type { TranscriptAppearance, TranscriptEvent } from '../protocol';
import { Icon } from './icons';
import type { Cell } from './messageRow';
import { Prose } from './prose';

type Props = {
  name: string;
  fallback?: string;
  cell: Cell;
  theme: TranscriptAppearance;
  post: (event: TranscriptEvent) => void;
};

export function Activity(props: Props) {
  const update = computed(() => props.cell.parts().get(props.name));
  const theme = () => props.theme;
  const press = () => {
    const current = update();
    if (!current?.part || props.cell.update()?.row.selection) return;
    props.post({
      kind: 'action',
      id: current.id,
      revision: current.revision,
      part: current.key,
      action: 'press',
    });
  };
  return (
    <If
      when={update()?.part}
      else={
        <If when={props.fallback}>
          <Text
            class="font-semibold p-3 rounded-lg"
            style={{
              color: theme().errorText,
              backgroundColor: theme().errorFill,
              fontSize: theme().fontSize,
            }}
          >
            {props.fallback}
          </Text>
        </If>
      }
    >
      {(part) => {
        const process = () => part().kind === 'process';
        const group = () => part().kind === 'group';
        const heading = () => process() || group();
        const canPress = () => !(process() && part().running);
        const color = () =>
          part().tone === 'danger'
            ? theme().destructive
            : part().tone === 'warning'
              ? theme().warning
              : heading()
                ? theme().muted
                : theme().tertiary;
        const status = computed(() => ({
          color: color(),
          fontSize: theme().captionSize,
          lineHeight: theme().captionHeight,
        }));
        const label = () => part().label;
        return (
          <View>
            <If when={heading() || part().kind === 'activity'}>
              <Collapsible
                open={!!part().expanded}
                content={
                  <View class="gap-1" style={{ paddingTop: group() ? 6 : 4 }}>
                    <Each of={part().children ?? []} key={(key) => key}>
                      {(child) => (
                        <Activity
                          name={child()}
                          cell={props.cell}
                          theme={theme()}
                          post={props.post}
                        />
                      )}
                    </Each>
                  </View>
                }
              >
                <View
                  class="flex-row items-center gap-1.5"
                  testID={'nsh-' + props.name}
                  style={{
                    minHeight: part().compact ? 32 : 40,
                    paddingVertical: part().compact ? 2 : 4,
                  }}
                  role={canPress() ? 'button' : undefined}
                  accessibilityLabel={label() + (part().detail ? ', ' + part().detail : '')}
                  accessibilityState={{
                    expanded: canPress() ? part().expanded : undefined,
                    busy: part().running,
                  }}
                  onPress={canPress() ? press : undefined}
                  hitSlop={4}
                >
                  <If when={part().icon}>
                    {(icon) => <Icon name={icon()} size={14} color={theme().muted} />}
                  </If>
                  <Text
                    class="shrink min-w-0 line-clamp-1"
                    style={{
                      color: part().running && !process() ? theme().foreground : color(),
                      fontSize: theme().compactSize,
                      lineHeight: theme().compactHeight,
                    }}
                  >
                    {label()}
                  </Text>
                  <If when={process() && !!part().detail}>
                    <Text style={status()}>·</Text>
                    <Text style={{ ...status(), numberOfLines: 1 }}>{part().detail}</Text>
                  </If>
                  <If when={canPress()}>
                    <Icon
                      name={part().expanded ? 'down' : 'right'}
                      color={heading() ? theme().muted : theme().tertiary}
                      size={12}
                    />
                  </If>
                  <If when={!process() && !!part().detail}>
                    <View class="flex-1" />
                    <Text
                      class={group() ? 'max-w-[50%]' : 'max-w-[38%]'}
                      testID={'nsh-status-' + props.name}
                      style={{ ...status(), numberOfLines: 1 }}
                    >
                      {part().detail}
                    </Text>
                  </If>
                </View>
              </Collapsible>
            </If>
            <If when={part().kind === 'prose'}>
              <Prose theme={theme()} pending={part().running} text={label()} />
            </If>
            <If when={part().kind === 'marker'}>
              <Text class="self-center" style={status()}>
                {label()}
              </Text>
            </If>
            <If when={part().kind === 'error'}>
              <View
                selectable
                class="gap-1.5 rounded-lg p-3"
                style={{
                  borderWidth: 1,
                  borderColor: theme().errorBorder,
                  backgroundColor: theme().errorFill,
                }}
                role={part().disabled ? undefined : 'button'}
                onPress={part().disabled ? undefined : press}
                accessibilityLabel={label() + ', ' + part().detail}
              >
                <View class="flex-row items-center gap-2">
                  <Icon name="error" size={15} color={theme().errorText} />
                  <Text
                    class="font-semibold flex-1"
                    style={{
                      fontSize: theme().fontSize,
                      lineHeight: theme().lineHeight,
                      color: theme().errorText,
                    }}
                  >
                    {label()}
                  </Text>
                  <If when={!part().disabled}>
                    <Icon name="right" size={16} color={theme().errorText} />
                  </If>
                </View>
                <Text
                  style={{
                    fontSize: theme().fontSize,
                    lineHeight: theme().lineHeight,
                    color: theme().errorText,
                  }}
                >
                  {part().detail}
                </Text>
              </View>
            </If>
            <If when={part().kind === 'source'}>
              <View
                role="button"
                class="self-start flex-row items-center gap-1.5 py-1.5"
                onPress={press}
                accessibilityLabel={label()}
              >
                <Icon name="sources" color={theme().muted} size={14} />
                <Text style={status()}>{label()}</Text>
                <Icon name="right" color={theme().muted} size={12} />
              </View>
            </If>
            <If when={part().kind === 'usage'}>
              <View
                role="button"
                class="self-end flex-row items-center py-1"
                onPress={press}
                hitSlop={6}
                accessibilityLabel={label()}
              >
                <If
                  when={part().detail}
                  else={<Icon name="info" size={theme().glyphSize} color={theme().muted} />}
                >
                  <Text class="line-clamp-1" style={status()}>
                    {part().detail}
                  </Text>
                </If>
              </View>
            </If>
          </View>
        );
      }}
    </If>
  );
}
