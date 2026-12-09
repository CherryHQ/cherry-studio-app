import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useUniwind } from 'uniwind';

import { TactilePressable } from '../components/tactile-pressable';
import { Typography } from '../components/typography';
import type { VisualThemePack } from '../visual-theme-contract';
import { useShaderClock } from './engine/use-shader-clock';
import { type BuiltinVisualThemeId, usePreparedVisualThemePack } from './registry';

export type MaterialGalleryOption<TId extends string = 'default' | BuiltinVisualThemeId> = {
  accessibilityHint?: string;
  description: string;
  id: TId;
  label: string;
};

export type MaterialGalleryProps<TId extends string = 'default' | BuiltinVisualThemeId> = {
  disabled?: boolean;
  onSelect: (id: TId) => void;
  options: readonly MaterialGalleryOption<TId>[];
  paused?: boolean;
  reducedMotion?: boolean;
  selectedId: TId;
};

const MONOCHROME_PREVIEW_BARS = [
  { height: 8, id: 'b0' },
  { height: 13, id: 'b1' },
  { height: 19, id: 'b2' },
  { height: 27, id: 'b3' },
  { height: 34, id: 'b4' },
  { height: 40, id: 'b5' },
  { height: 34, id: 'b6' },
  { height: 27, id: 'b7' },
  { height: 19, id: 'b8' },
  { height: 13, id: 'b9' },
  { height: 8, id: 'b10' },
] as const;

const EMPTY_VOICE_TOKENS = {};
const STATIC_PREVIEW_TIME = 1.8;

/**
 * Two-column miniature chat-scene material gallery rendering live GPU pack previews alongside the
 * static monochrome default card.
 */
export function MaterialGallery<TId extends string = 'default' | BuiltinVisualThemeId>({
  disabled = false,
  onSelect,
  options,
  paused = false,
  reducedMotion = false,
  selectedId,
}: MaterialGalleryProps<TId>) {
  const { theme } = useUniwind();
  const colorScheme: 'light' | 'dark' = theme === 'dark' ? 'dark' : 'light';
  const rows: (readonly MaterialGalleryOption<TId>[])[] = Array.from(
    { length: Math.ceil(options.length / 2) },
    (_, rowIndex) => options.slice(rowIndex * 2, rowIndex * 2 + 2),
  );

  return (
    <View className="gap-3 py-2">
      {rows.map((row, rowIndex) => (
        <View className="flex-row gap-3" key={row[0]?.id ?? rowIndex} testID="material-theme-row">
          {row.map((option) => (
            <MaterialPreviewCard
              colorScheme={colorScheme}
              isDisabled={disabled && option.id !== 'default'}
              key={option.id}
              onSelect={onSelect}
              option={option}
              previewPaused={paused}
              reducedMotion={reducedMotion}
              selected={option.id === selectedId}
            />
          ))}
          {row.length < 2 ? <View className="flex-1" testID="material-theme-row-spacer" /> : null}
        </View>
      ))}
    </View>
  );
}

function MaterialPreviewCard<TId extends string>({
  colorScheme,
  isDisabled,
  onSelect,
  option,
  previewPaused,
  reducedMotion,
  selected,
}: {
  colorScheme: 'light' | 'dark';
  isDisabled: boolean;
  onSelect: (id: TId) => void;
  option: MaterialGalleryOption<TId>;
  previewPaused: boolean;
  reducedMotion: boolean;
  selected: boolean;
}) {
  const pack = usePreparedVisualThemePack(option.id);

  return (
    <TactilePressable
      accessibilityHint={isDisabled ? option.accessibilityHint : undefined}
      accessibilityLabel={option.label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: isDisabled }}
      className={isDisabled ? 'flex-1 opacity-45' : 'flex-1'}
      contentClassName="items-center gap-2.5"
      disabled={isDisabled}
      onPress={() => onSelect(option.id)}
      testID={`visual-theme-option-${option.id}`}
    >
      <View
        className={
          selected
            ? 'w-full overflow-hidden rounded-2xl border-2 border-foreground p-1'
            : 'w-full overflow-hidden rounded-2xl border-2 border-transparent p-1'
        }
      >
        <View className="h-41 w-full justify-between overflow-hidden rounded-xl border border-border bg-background">
          {pack ? (
            <PackPreviewStage
              colorScheme={colorScheme}
              pack={pack}
              paused={previewPaused}
              reducedMotion={reducedMotion}
              selected={selected}
            />
          ) : (
            <DefaultPreviewStage />
          )}
        </View>
      </View>

      <View className="items-center gap-0.5 px-1">
        <Typography.Compact
          align="center"
          emphasis="medium"
          numberOfLines={1}
          tone={selected ? 'default' : 'muted'}
        >
          {option.label}
        </Typography.Compact>
        <Typography.Caption align="center" numberOfLines={1}>
          {option.description}
        </Typography.Caption>
      </View>
    </TactilePressable>
  );
}

function DefaultPreviewStage() {
  return (
    <>
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <View className="size-5.5 items-center justify-center">
          <View className="size-3 rounded-full bg-muted-foreground/45" />
        </View>
        <View className="gap-1">
          <View className="h-1.5 w-14 rounded-full bg-border-strong" />
          <View className="h-1.5 w-9 rounded-full bg-border" />
        </View>
      </View>

      <View className="h-14 w-full flex-row items-center justify-center gap-0.75">
        {MONOCHROME_PREVIEW_BARS.map((bar) => (
          <View
            className="w-0.5 rounded-full bg-foreground/45"
            key={bar.id}
            style={{ height: bar.height }}
          />
        ))}
      </View>

      <View className="px-3 pb-3.5">
        <View className="h-8 w-full flex-row items-center justify-between rounded-full border border-border bg-card px-2.5">
          <View className="size-3.5 rounded-full bg-secondary" />
          <View className="mx-1.5 h-1.5 flex-1 rounded-full bg-border" />
          <View className="size-3.5 rounded-full bg-foreground/80" />
        </View>
      </View>
    </>
  );
}

function PackPreviewStage({
  colorScheme,
  pack,
  paused,
  reducedMotion,
  selected,
}: {
  colorScheme: 'light' | 'dark';
  pack: VisualThemePack;
  paused: boolean;
  reducedMotion: boolean;
  selected: boolean;
}) {
  const stagePaused = paused || !selected;
  const audioLevel = useSharedValue(0.42);
  const audioPeak = useSharedValue(0.56);
  const phaseCode = useSharedValue(2);
  const presence = useSharedValue(1);
  const voiceTime = useShaderClock({
    initialTime: STATIC_PREVIEW_TIME,
    paused: stagePaused,
    reducedMotion,
    tier: 'ambient',
  });
  const ThinkingDecoration = pack.surfaces.thinking;
  const VoiceRenderer = pack.surfaces.voice;

  return (
    <>
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <View className="size-5.5 items-center justify-center">
          {ThinkingDecoration ? (
            <ThinkingDecoration
              colorScheme={colorScheme}
              mode="reasoning"
              paused={stagePaused}
              reducedMotion={reducedMotion}
            />
          ) : (
            <View className="size-3 rounded-full bg-muted-foreground/45" />
          )}
        </View>
        <View className="gap-1">
          <View className="h-1.5 w-14 rounded-full bg-border-strong" />
          <View className="h-1.5 w-9 rounded-full bg-border" />
        </View>
      </View>

      <View className="h-14 w-full items-center justify-center overflow-hidden">
        {VoiceRenderer ? (
          <VoiceRenderer
            audioLevel={audioLevel}
            audioPeak={audioPeak}
            colorScheme={colorScheme}
            height={56}
            paused={stagePaused}
            phase="listening"
            phaseCode={phaseCode}
            placement="stage"
            presence={presence}
            rawLevel={audioLevel}
            reducedMotion={reducedMotion}
            time={voiceTime}
            tokens={EMPTY_VOICE_TOKENS}
            width={160}
          />
        ) : null}
      </View>

      <View className="px-3 pb-3.5">
        <View
          className={
            selected
              ? 'h-8 w-full flex-row items-center justify-between rounded-full border border-foreground/25 bg-card px-2.5'
              : 'h-8 w-full flex-row items-center justify-between rounded-full border border-border/60 bg-card px-2.5'
          }
        >
          <View className="size-3.5 rounded-full bg-secondary" />
          <View className="mx-1.5 h-1.5 flex-1 rounded-full bg-border" />
          <View className="size-3.5 rounded-full bg-foreground/80" />
        </View>
      </View>
    </>
  );
}
