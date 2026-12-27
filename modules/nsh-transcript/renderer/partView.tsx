import { computed, Image, signal, Text, View } from 'nsh';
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

import { resolvePreviewSize } from '../../../packages/ui/src/components/file-preview/preview-size';
import {
  attachmentDescription,
  fileDisplayStem,
} from '../../../packages/ui/src/components/file-preview/utils/file-labels';
import { attachmentAspectRatio } from '../../../packages/ui/src/components/image-viewport/image-coordinates';
import type {
  TranscriptPart,
  TranscriptAppearance,
  TranscriptEvent,
  TranscriptValue,
} from '../protocol';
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
  const color = computed(() => ({
    color: theme().foreground,
    fontSize: theme().fontSize,
    lineHeight: theme().lineHeight,
  }));
  const small = computed(() => ({
    color: theme().muted,
    fontSize: theme().compactSize,
    lineHeight: theme().compactHeight,
  }));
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
        const panel = () => kind() === 'card' && part().surface === 'panel';
        const primary = () => part().variant === 'default';
        return (
          <View
            class={kind() === 'card' ? 'gap-3' : 'gap-2'}
            style={
              panel()
                ? {
                    backgroundColor: theme().card,
                    borderColor: theme().subtleBorder,
                    borderWidth: 1,
                    padding: 16,
                    borderRadius: 16,
                  }
                : {}
            }
          >
            <If when={kind() === 'disclosure'}>
              <View
                role="button"
                accessibilityState={{ expanded: !!part().expanded }}
                accessibilityLabel={label()}
                onPress={() => send()}
                class="flex-row items-center gap-2 min-h-10 py-2"
              >
                <Text class="font-medium flex-1" style={color()}>
                  {label()}
                </Text>
                <Icon
                  name={part().expanded ? 'down' : 'right'}
                  color={theme().muted}
                  size={theme().glyphSize}
                />
              </View>
            </If>
            <If when={kind() === 'file'}>
              <Attachment part={part()} cell={props.cell} theme={theme()} open={() => send()} />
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
                class={
                  kind() === 'heading' || kind() === 'card'
                    ? 'font-semibold'
                    : kind() === 'badge'
                      ? 'self-start rounded-full font-medium px-2 py-0.5'
                      : ''
                }
                style={
                  kind() === 'heading' || kind() === 'card'
                    ? { color: theme().foreground, ...theme().heading[1] }
                    : kind() === 'badge'
                      ? {
                          ...muted(),
                          color: theme().foreground,
                          backgroundColor: theme().secondary,
                        }
                      : kind() === 'caption' || kind() === 'metric'
                        ? small()
                        : color()
                }
              >
                {label()}
              </Text>
            </If>
            <If when={kind() === 'metric'}>
              <Text class="text-2xl font-semibold" style={{ color: theme().foreground }}>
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
                class="min-h-10 rounded-xl px-3 py-2"
                style={{
                  ...small(),
                  color: theme().foreground,
                  backgroundColor: theme().codeBlock,
                  borderWidth: 1,
                  borderColor: part().invalid ? theme().destructive : theme().subtleBorder,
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
              <View class="flex-row items-center gap-2">
                <Text class="flex-1" style={color()}>
                  {label()}
                </Text>
                <View
                  role="button"
                  accessibilityLabel={part().decrease}
                  class="size-9 rounded-full items-center justify-center"
                  style={{
                    backgroundColor: theme().secondary,
                    opacity: part().disabled || value() === part().min ? 0.4 : 1,
                  }}
                  hitSlop={4}
                  onPress={value() === part().min ? undefined : () => send(value() - 1)}
                  accessibilityState={{ disabled: part().disabled || value() === part().min }}
                >
                  <Text style={color()}>−</Text>
                </View>
                <Text class="min-w-6 text-center" style={{ ...small(), color: theme().foreground }}>
                  {String(value())}
                </Text>
                <View
                  role="button"
                  accessibilityLabel={part().increase}
                  class="size-9 rounded-full items-center justify-center"
                  style={{
                    backgroundColor: theme().secondary,
                    opacity: part().disabled || value() === part().max ? 0.4 : 1,
                  }}
                  hitSlop={4}
                  onPress={value() === part().max ? undefined : () => send(value() + 1)}
                  accessibilityState={{ disabled: part().disabled || value() === part().max }}
                >
                  <Text style={color()}>+</Text>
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
                class="items-center justify-center rounded-xl min-h-11 py-2.5 px-4"
                onPress={() => send()}
                style={{
                  backgroundColor: primary() ? theme().foreground : theme().secondary,
                  opacity: part().disabled ? 0.4 : 1,
                }}
              >
                <Text
                  class="font-medium"
                  style={{ ...color(), color: primary() ? theme().surface : theme().foreground }}
                >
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

function Attachment(
  props: Pick<Props, 'cell' | 'theme'> & { part: TranscriptPart; open: () => void },
) {
  const user = () => props.cell.update()?.row.role === 'user';
  const theme = () => props.theme;
  const part = () => props.part;
  const size = resolvePreviewSize();
  const note = computed(() => ({
    color: theme().muted,
    fontSize: theme().compactSize,
    lineHeight: theme().compactHeight,
  }));
  const title = computed(() => ({
    color: theme().foreground,
    fontSize: theme().fontSize,
    lineHeight: theme().lineHeight,
  }));
  const loaded = signal<{ src: string; ratio: number } | undefined>(undefined);
  const ratio = () => {
    const image = loaded();
    return image && image.src === part().thumbnail
      ? image.ratio
      : (props.cell.update()?.row.initialImageAspectRatio ?? 1);
  };
  return (
    <View
      role="button"
      accessibilityLabel={part().label}
      accessibilityState={{ disabled: part().disabled }}
      onPress={props.open}
      class="rounded-xl overflow-hidden"
      style={{ width: user() ? size : '100%', backgroundColor: theme().secondary }}
    >
      <If
        when={part().thumbnail}
        else={
          <If
            when={user()}
            else={
              <View
                class="flex-row items-center h-16 rounded-xl"
                style={{ borderWidth: 1, borderColor: theme().border }}
              >
                <View class="size-16 items-center justify-center">
                  <View
                    class="size-10 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: theme().surface,
                      borderColor: theme().border,
                      borderWidth: 1,
                    }}
                  >
                    <Icon name="file" size={20} color={theme().muted} />
                  </View>
                </View>
                <View class="flex-1 min-w-0 pr-3 gap-0.5">
                  <Text class="line-clamp-1" style={title()}>
                    {fileDisplayStem(part().label)}
                  </Text>
                  <Text class="line-clamp-1" style={note()}>
                    {part().detail ??
                      attachmentDescription(part().category ?? '', part().extension)}
                  </Text>
                </View>
              </View>
            }
          >
            <View
              class="p-2 justify-between rounded-xl items-start"
              style={{ height: size, borderWidth: 1, borderColor: theme().border }}
            >
              <If when={part().extension} else={<Icon name="file" color={theme().muted} />}>
                <View
                  class="px-1.5 py-0.5 rounded-md"
                  style={{ borderWidth: 1, borderColor: theme().border }}
                >
                  <Text class="font-semibold" style={title()}>
                    {part().extension}
                  </Text>
                </View>
              </If>
              <Text class="line-clamp-2" style={title()}>
                {part().label}
              </Text>
            </View>
          </If>
        }
      >
        {(src) => (
          <Image
            testID="nsh-thumbnail"
            src={src()}
            accessibilityLabel={part().label}
            onLoad={({ size }) => {
              if (!user() && size.width > 0 && size.height > 0)
                loaded.set({ src: src(), ratio: attachmentAspectRatio(size.width, size.height) });
            }}
            style={{
              width: '100%',
              aspectRatio: user() ? 1 : ratio(),
              objectFit: user() ? 'cover' : 'contain',
            }}
          />
        )}
      </If>
      <If when={part().detail && (user() || part().thumbnail)}>
        <Text class="px-2 py-1 line-clamp-2" style={note()}>
          {part().detail}
        </Text>
      </If>
    </View>
  );
}
