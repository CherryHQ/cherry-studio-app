import { Section, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import type { VisualThemePack } from '@cherrystudio/ui/visual-theme-contract';
import { usePreparedVisualThemePack, useShaderClock } from '@cherrystudio/ui/visual-theme-packs';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useUniwind } from 'uniwind';

import { useLiveReducedMotion } from '@/frontend/appShell/speechPlayback/useLiveReducedMotion';
import { usePreference } from '@/frontend/data/hooks';
import type { VisualMaterialThemeId } from '@/shared/data/preference';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

type VisualThemeOption = {
  descriptionKey:
    | 'settings.visualTheme.description.default'
    | 'settings.visualTheme.description.livingLight'
    | 'settings.visualTheme.description.liquidMercury'
    | 'settings.visualTheme.description.kineticStardust'
    | 'settings.visualTheme.description.solarAmber';
  id: VisualMaterialThemeId;
  labelKey:
    | 'settings.visualTheme.option.default'
    | 'settings.visualTheme.option.livingLight'
    | 'settings.visualTheme.option.liquidMercury'
    | 'settings.visualTheme.option.kineticStardust'
    | 'settings.visualTheme.option.solarAmber';
};

const VISUAL_THEME_OPTIONS: readonly VisualThemeOption[] = [
  {
    descriptionKey: 'settings.visualTheme.description.default',
    id: 'default',
    labelKey: 'settings.visualTheme.option.default',
  },
  {
    descriptionKey: 'settings.visualTheme.description.livingLight',
    id: 'living-light',
    labelKey: 'settings.visualTheme.option.livingLight',
  },
  {
    descriptionKey: 'settings.visualTheme.description.liquidMercury',
    id: 'liquid-mercury',
    labelKey: 'settings.visualTheme.option.liquidMercury',
  },
  {
    descriptionKey: 'settings.visualTheme.description.kineticStardust',
    id: 'kinetic-stardust',
    labelKey: 'settings.visualTheme.option.kineticStardust',
  },
  {
    descriptionKey: 'settings.visualTheme.description.solarAmber',
    id: 'solar-amber',
    labelKey: 'settings.visualTheme.option.solarAmber',
  },
];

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
const VISUAL_THEME_ROWS: readonly (readonly VisualThemeOption[])[] = Array.from(
  { length: Math.ceil(VISUAL_THEME_OPTIONS.length / 2) },
  (_, rowIndex) => VISUAL_THEME_OPTIONS.slice(rowIndex * 2, rowIndex * 2 + 2),
);

/**
 * Dedicated Material settings screen presenting live miniature chat-scene preview cards for each
 * registered visual pack while locking selection to `'default'` under active Reduce Motion and
 * pausing GPU clocks when unfocused or while prewarming shaders asynchronously.
 */
export default function MaterialSettingsScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { theme } = useUniwind();
  const isFocused = useIsFocused();
  const [visualThemeId, setVisualThemeId] = usePreference('ui.visual_theme');
  const reducedMotion = useLiveReducedMotion();
  const colorScheme: 'light' | 'dark' = theme === 'dark' ? 'dark' : 'light';
  const effectiveId: VisualMaterialThemeId = reducedMotion ? 'default' : visualThemeId;
  const previewPaused = reducedMotion || !isFocused;

  const handleSelect = (nextTheme: VisualMaterialThemeId) => {
    if (reducedMotion || nextTheme === visualThemeId) return;
    haptics.light();
    void setVisualThemeId(nextTheme).catch(() => {
      toast.show({ label: t('settings.visualTheme.saveFailed'), variant: 'danger' });
    });
  };

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ title: t('settings.visualTheme.title') }}
    >
      <Section footer={reducedMotion ? t('settings.visualTheme.reducedMotionHint') : undefined}>
        <Section.Item testID="material-theme-gallery">
          <View className="gap-3 py-2">
            {VISUAL_THEME_ROWS.map((row, rowIndex) => (
              <View
                className="flex-row gap-3"
                key={row[0]?.id ?? rowIndex}
                testID="material-theme-row"
              >
                {row.map((option) => (
                  <MaterialThemeCard
                    colorScheme={colorScheme}
                    isDisabled={reducedMotion && option.id !== 'default'}
                    key={option.id}
                    onSelect={handleSelect}
                    option={option}
                    previewPaused={previewPaused}
                    reducedMotion={reducedMotion}
                    selected={option.id === effectiveId}
                  />
                ))}
                {row.length < 2 ? (
                  <View className="flex-1" testID="material-theme-row-spacer" />
                ) : null}
              </View>
            ))}
          </View>
        </Section.Item>
      </Section>
    </SettingsScrollPage>
  );
}

function MaterialThemeCard({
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
  onSelect: (id: VisualMaterialThemeId) => void;
  option: VisualThemeOption;
  previewPaused: boolean;
  reducedMotion: boolean;
  selected: boolean;
}) {
  const { t } = useTranslation();
  const pack = usePreparedVisualThemePack(option.id);

  return (
    <Pressable
      accessibilityHint={isDisabled ? t('settings.visualTheme.reducedMotionHint') : undefined}
      accessibilityLabel={t(option.labelKey)}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: isDisabled }}
      className={
        isDisabled
          ? 'flex-1 items-center gap-2.5 opacity-45'
          : 'flex-1 items-center gap-2.5 active:opacity-80'
      }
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
        <View className="h-[164px] w-full justify-between overflow-hidden rounded-[14px] border border-border bg-background">
          {pack ? (
            <PackPreviewStage
              colorScheme={colorScheme}
              pack={pack}
              paused={previewPaused}
              reducedMotion={reducedMotion}
            />
          ) : (
            <DefaultPreviewStage />
          )}
        </View>
      </View>

      <View className="items-center gap-0.5 px-1">
        <Text
          className={
            selected
              ? 'text-center text-sm font-medium text-foreground'
              : 'text-center text-sm font-medium text-muted-foreground'
          }
          numberOfLines={1}
        >
          {t(option.labelKey)}
        </Text>
        <Text className="text-center text-xs text-muted-foreground" numberOfLines={1}>
          {t(option.descriptionKey)}
        </Text>
      </View>
    </Pressable>
  );
}

function DefaultPreviewStage() {
  return (
    <>
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <View className="size-[22px] items-center justify-center">
          <View className="size-3 rounded-full bg-muted-foreground/45" />
        </View>
        <View className="gap-1">
          <View className="h-1.5 w-14 rounded-full bg-border-strong" />
          <View className="h-1.5 w-9 rounded-full bg-border" />
        </View>
      </View>

      <View className="h-14 w-full flex-row items-center justify-center gap-[3px]">
        {MONOCHROME_PREVIEW_BARS.map((bar) => (
          <View
            className="w-[2.5px] rounded-full bg-foreground/45"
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
}: {
  colorScheme: 'light' | 'dark';
  pack: VisualThemePack;
  paused: boolean;
  reducedMotion: boolean;
}) {
  const activeProgress = useSharedValue(1);
  const audioLevel = useSharedValue(0.42);
  const audioPeak = useSharedValue(0.56);
  const phaseCode = useSharedValue(2);
  const presence = useSharedValue(1);
  const voiceTime = useShaderClock({ paused, reducedMotion, tier: 'ambient' });
  const ThinkingDecoration = pack.surfaces.thinking;
  const VoiceRenderer = pack.surfaces.voice;
  const ComposerDecoration = pack.surfaces.composer;

  return (
    <>
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <View className="size-[22px] items-center justify-center">
          {ThinkingDecoration ? (
            <ThinkingDecoration
              colorScheme={colorScheme}
              mode="reasoning"
              paused={paused}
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
            paused={paused}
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
        <View className="relative w-full">
          {ComposerDecoration ? (
            <View pointerEvents="none" style={styles.composerGlowLayer}>
              <ComposerDecoration
                activeProgress={activeProgress}
                colorScheme={colorScheme}
                cornerRadius={16}
                paused={paused}
                reducedMotion={reducedMotion}
                streaming={false}
              />
            </View>
          ) : null}
          <View className="h-8 w-full flex-row items-center justify-between rounded-full border border-border/60 bg-card px-2.5">
            <View className="size-3.5 rounded-full bg-secondary" />
            <View className="mx-1.5 h-1.5 flex-1 rounded-full bg-border" />
            <View className="size-3.5 rounded-full bg-foreground/80" />
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  composerGlowLayer: {
    bottom: -18,
    left: -18,
    position: 'absolute',
    right: -18,
    top: -18,
  },
});
