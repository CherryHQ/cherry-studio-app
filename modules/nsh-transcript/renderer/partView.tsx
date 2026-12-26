import { computed, Image, Text, View } from 'nsh';
import {
  Calendar,
  type CalendarValue,
  Checkbox,
  Input,
  Progress,
  Radio,
  Slider,
  Switch,
} from 'nsh/base';

import type { TranscriptAppearance, TranscriptEvent, TranscriptValue } from '../protocol';
import { Icon } from './icons';
import type { Cell } from './messageRow';

type Props = {
  cell: Cell;
  name: string;
  theme: TranscriptAppearance;
  post: (event: TranscriptEvent) => void;
  fallback?: string;
};

// The embedded document only sees values and control identities. The host owns
// all field rules, file resolution and submission.
export function PartView(props: Props) {
  const update = computed(() => props.cell.parts().get(props.name));
  const theme = () => props.theme;
  const color = computed(() => ({ color: theme().foreground, fontSize: theme().fontSize }));
  const muted = computed(() => ({ color: theme().muted, fontSize: theme().captionSize }));
  const send = (value?: TranscriptValue) => {
    const current = update();
    if (!current?.part || current.part.disabled || props.cell.update()?.row.selection) return;
    props.post({
      kind: 'action',
      id: current.id,
      revision: current.revision,
      part: current.key,
      action: current.part.field ?? 'press',
      value,
    });
  };
  const selectDates = ({ value }: { value: CalendarValue }) => {
    if (Array.isArray(value)) send(value.filter(Boolean).join('/'));
  };
  return (
    <If
      when={update()?.part}
      else={
        <If when={props.fallback}>
          <Text style={muted()}>{props.fallback}</Text>
        </If>
      }
    >
      {(part) => {
        const kind = () => part().kind;
        const label = () => part().label;
        const detail = () => part().detail;
        const value = () => Number(part().value);
        const user = () => props.cell.update()?.row.role === 'user';
        return (
          <View
            class="gap-2"
            style={{
              backgroundColor: kind() === 'card' ? theme().secondary : 'transparent',
              padding: kind() === 'card' ? 14 : 0,
              borderRadius: 16,
            }}
          >
            <If when={kind() === 'disclosure'}>
              <View
                role="button"
                accessibilityState={{ expanded: !!part().expanded }}
                accessibilityLabel={label()}
                onPress={() => send()}
                class="py-1"
              >
                <Text class="font-medium" style={color()}>
                  {(part().expanded ? '▾ ' : '▸ ') + label()}
                </Text>
              </View>
            </If>
            <If when={kind() === 'file'}>
              <View
                role="button"
                accessibilityLabel={label()}
                accessibilityState={{ disabled: part().disabled }}
                onPress={() => send()}
                class="rounded-xl overflow-hidden"
                style={{ backgroundColor: theme().secondary }}
              >
                <If
                  when={part().thumbnail}
                  else={
                    <View class="flex-row items-center gap-2 px-3 py-2">
                      <Icon name="file" color={theme().muted} />
                      <Text class="shrink" style={color()}>
                        {label()}
                      </Text>
                    </View>
                  }
                >
                  {(src) => (
                    <Image
                      testID="nsh-thumbnail"
                      src={src()}
                      accessibilityLabel={label()}
                      style={{
                        width: user() ? 104 : '100%',
                        height: user() ? 104 : 210,
                        objectFit: user() ? 'cover' : 'contain',
                      }}
                    />
                  )}
                </If>
                <If when={detail()}>
                  <Text class="px-3 pb-2" style={muted()}>
                    {detail()}
                  </Text>
                </If>
              </View>
            </If>
            <If
              when={
                !!label() &&
                kind() !== 'file' &&
                kind() !== 'disclosure' &&
                kind() !== 'button' &&
                kind() !== 'switch' &&
                kind() !== 'stepper'
              }
            >
              <Text
                class={kind() === 'heading' || kind() === 'card' ? 'font-semibold' : ''}
                style={
                  kind() === 'caption' || kind() === 'metric' || kind() === 'badge'
                    ? muted()
                    : color()
                }
              >
                {label()}
              </Text>
            </If>
            <If when={kind() === 'metric'}>
              <Text
                class="font-semibold"
                style={{ color: theme().foreground, fontSize: theme().fontSize + 3 }}
              >
                {String(part().value)}
              </Text>
            </If>
            <If when={kind() === 'table'}>
              <Each of={part().rows} key="index">
                {(row, i) => (
                  <View class="flex-row gap-2 py-1">
                    <Each of={row()} key="index">
                      {(text) => (
                        <Text class="flex-1" style={i() === 0 ? muted() : color()}>
                          {text()}
                        </Text>
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </If>
            <If when={kind() === 'progress'}>
              <Progress
                value={value()}
                trackClass="h-2 rounded-full overflow-hidden"
                trackStyle={{ backgroundColor: theme().bubble }}
                indicatorClass="h-full rounded-full"
                indicatorStyle={{ backgroundColor: theme().primary }}
                accessibilityLabel={label()}
              />
            </If>
            <If when={kind() === 'switch'}>
              <View class="flex-row items-center justify-between gap-3">
                <Text class="shrink" style={color()}>
                  {label()}
                </Text>
                <Switch
                  class="flex-row items-center"
                  hitSlop={6}
                  trackClass="w-11 p-0.5 rounded-full"
                  trackStyle={{ backgroundColor: part().value ? theme().primary : theme().muted }}
                  thumbClass="size-5 rounded-full bg-white checked:translate-x-5"
                  checked={!!part().value}
                  accessibilityLabel={label()}
                  onChange={({ checked }) => send(checked)}
                />
              </View>
            </If>
            <If when={kind() === 'dateRange'}>
              {() => {
                const dates = computed(() => String(part().value ?? '').split('/'));
                return (
                  <Calendar
                    range
                    value={[dates()[0] || null, dates()[1] || null]}
                    accessibilityLabel={label()}
                    headerClass="flex-row items-center justify-between"
                    rowClass="flex-row justify-between"
                    itemClass="h-10 items-center justify-center rounded-lg selected:bg-primary/20 selected:font-semibold data-outside:opacity-50"
                    itemStyle={color()}
                    onChangeStart={selectDates}
                    onChange={selectDates}
                  />
                );
              }}
            </If>
            <If when={kind() === 'input' || kind() === 'number'}>
              <Input
                accessibilityLabel={label()}
                multiline={part().multiline}
                keyboardType={kind() === 'number' ? 'number-pad' : 'default'}
                value={String(part().value ?? '')}
                maxLength={part().maxLength}
                class="rounded-lg px-3 py-2"
                style={{
                  ...color(),
                  borderWidth: 1,
                  borderColor: part().invalid ? theme().destructive : theme().muted,
                }}
                onChange={(e) => send(e.value)}
              />
            </If>
            <If when={kind() === 'slider'}>
              <Text style={color()}>{String(value())}</Text>
              <Slider
                class="flex-row items-center h-9"
                trackClass="flex-1 h-2 px-2 rounded-full"
                trackStyle={{ backgroundColor: theme().bubble }}
                indicatorClass="h-full"
                rangeClass="rounded-full"
                rangeStyle={{ backgroundColor: theme().primary }}
                thumbClass="size-5 rounded-full"
                thumbStyle={{ backgroundColor: theme().primary }}
                accessibilityLabel={label()}
                min={part().min}
                max={part().max}
                step={1}
                value={value()}
                onChange={(e) => {
                  if (typeof e.value === 'number') send(e.value);
                }}
              />
            </If>
            <If when={kind() === 'stepper'}>
              <View class="flex-row items-center gap-3">
                <Text class="flex-1" style={color()}>
                  {label()}
                </Text>
                <View
                  role="button"
                  accessibilityLabel={part().decrease}
                  class="p-2"
                  onPress={() => send(value() - 1)}
                  accessibilityState={{ disabled: value() === part().min }}
                >
                  <Text style={value() === part().min ? muted() : color()}>−</Text>
                </View>
                <Text style={color()}>{String(value())}</Text>
                <View
                  role="button"
                  accessibilityLabel={part().increase}
                  class="p-2"
                  onPress={() => send(value() + 1)}
                  accessibilityState={{ disabled: value() === part().max }}
                >
                  <Text style={value() === part().max ? muted() : color()}>+</Text>
                </View>
              </View>
            </If>
            <If when={kind() === 'choice' || kind() === 'tabs'}>
              <View
                class="gap-2"
                style={{ flexDirection: kind() === 'tabs' ? 'row' : 'column', flexWrap: 'wrap' }}
              >
                <Each of={part().options} key="index">
                  {(option, index) => {
                    const active = () => !!part().selected?.includes(index());
                    return (
                      <If
                        when={part().multiple}
                        else={
                          <Radio
                            checked={active()}
                            accessibilityLabel={option()}
                            class="rounded-lg px-3 py-2"
                            style={{ backgroundColor: active() ? theme().bubble : 'transparent' }}
                            onChange={() => send(index())}
                          >
                            <Text
                              style={{
                                ...color(),
                                color: active() ? theme().primary : theme().foreground,
                              }}
                            >
                              {option()}
                            </Text>
                          </Radio>
                        }
                      >
                        <Checkbox
                          checked={active()}
                          accessibilityLabel={option()}
                          class="flex-row items-center gap-2 py-2"
                          indicatorClass="size-5 items-center justify-center rounded-md border"
                          indicatorStyle={{
                            borderColor: active() ? theme().primary : theme().muted,
                          }}
                          indicator={
                            <If when={active()}>
                              <Icon name="check" color={theme().primary} size={16} />
                            </If>
                          }
                          onChange={() => send(index())}
                        >
                          <Text class="shrink" style={color()}>
                            {option()}
                          </Text>
                        </Checkbox>
                      </If>
                    );
                  }}
                </Each>
              </View>
            </If>
            <If when={kind() !== 'file' && !!detail()}>
              <Text style={muted()}>{detail()}</Text>
            </If>
            <If when={kind() === 'button'}>
              <View
                role="button"
                accessibilityLabel={label()}
                accessibilityState={{ disabled: part().disabled }}
                class="items-center rounded-xl py-2 px-3"
                onPress={() => send()}
                style={{ backgroundColor: theme().bubble, opacity: part().disabled ? 0.5 : 1 }}
              >
                <Text class="font-medium" style={{ color: theme().primary }}>
                  {label()}
                </Text>
              </View>
            </If>
            <If when={part().children?.length}>
              <View
                class="gap-3"
                style={{
                  flexDirection: kind() === 'row' || kind() === 'grid' ? 'row' : 'column',
                  flexWrap: kind() === 'row' || kind() === 'grid' ? 'wrap' : 'nowrap',
                }}
              >
                <Each of={part().children}>
                  {(child) => (
                    <View
                      style={{
                        flexGrow: kind() === 'grid' ? 1 : 0,
                        flexBasis: kind() === 'grid' ? '44%' : 'auto',
                      }}
                    >
                      <PartView
                        name={child()}
                        cell={props.cell}
                        theme={theme()}
                        post={props.post}
                      />
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        );
      }}
    </If>
  );
}
