import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import type { CanonicalParamKey } from '@cherrystudio/provider-registry';
import {
  BottomSheet,
  Button,
  DisclosureChevron,
  DisclosureContent,
  Input,
  Section,
  Slider,
  Switch,
  Tabs,
  TextField,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { duration, easing } from '@cherrystudio/ui/motion';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import type { TFunction } from 'i18next';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  I18nManager,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';
import {
  getGifParamConstraints,
  getImageParamFields,
  isImageParamDraftValid,
  parseImageRatio,
  reconcileImageParamDraft,
  type ImageParamDraft,
  type ImageParamField,
  type ResolvedImageGenerationMode,
} from '@/shared/utils/imageGenerationParams';

import {
  imageParamLabel,
  imageParamOptionLabel,
  optionRatioLabel,
  pixelSizeLabel,
} from './imageGenerationLabels';
import {
  formatCustomSizeValue,
  isInlineStepperRange,
  isShortInlineTextKey,
  isVisualDimensionField,
  partitionPaintingSettingsFields,
} from './paintingSettingsLayout';

type PaintingSettingsModelRow = {
  icon?: ReactNode;
  label: string;
  onPress: () => void;
  providerName?: string;
};

type PaintingSettingsBottomSheetProps = {
  /** Shown first when the caller has no model control of its own. */
  model?: PaintingSettingsModelRow;
  modeSwitch?: {
    onChange: (mode: 'default' | 'upscale') => void;
    value: 'default' | 'upscale';
  };
  onDismiss: () => void;
  onReset?: () => void;
  onValueChange: (key: string, value: unknown) => void;
  resolvedMode: ResolvedImageGenerationMode | undefined;
  values: ImageParamDraft;
};

type Subpage =
  | { kind: 'enum'; key: CanonicalParamKey }
  | { kind: 'customSize'; key: CanonicalParamKey; pairedKey: string }
  | { kind: 'text'; key: CanonicalParamKey };

type FieldOfType<T extends ImageParamField['spec']['type']> = ImageParamField & {
  spec: Extract<ImageParamField['spec'], { type: T }>;
};

type FieldActions = Pick<PaintingSettingsBottomSheetProps, 'onValueChange' | 'values'>;
type RootFieldActions = FieldActions & { onPush: (page: Subpage) => void };

const PAGE_INSET = 24;
const RATIO_GAP = 8;

export function PaintingSettingsBottomSheet({
  model,
  modeSwitch,
  onDismiss,
  onReset,
  onValueChange,
  resolvedMode,
  values,
}: PaintingSettingsBottomSheetProps) {
  const { t } = useTranslation();
  const [stack, setStack] = useState<{ page: Subpage; exiting: boolean; entryId: number } | null>(
    null,
  );
  const [droppedCount, setDroppedCount] = useState(0);
  const fields = getImageParamFields(resolvedMode, values);
  const page = stack?.page;
  const field = page ? fields.find((candidate) => candidate.key === page.key) : undefined;
  if (stack && !field) {
    setStack(null);
    setDroppedCount((count) => count + 1);
  }
  const activeStack = stack && field ? stack : null;
  const activeSubpage = activeStack && !activeStack.exiting ? activeStack.page : null;
  const gif = getGifParamConstraints(resolvedMode, values);
  const { onLayout, width } = useLayoutWidth();
  const reduced = useLiveReducedMotion();
  const progress = useSharedValue(0);
  const direction = I18nManager.isRTL ? -1 : 1;
  const travel = reduced ? 0 : width * direction;
  const timing = {
    duration: reduced ? duration.fast : duration.base,
    easing: easing.settle,
    // Reduce Motion is handled here as an opacity-only transition.
    reduceMotion: ReduceMotion.Never,
  };

  // Both pages share a progress value so a new push can reverse an in-flight pop.
  const rootStyle = useAnimatedStyle(() => ({
    opacity: 1 - (reduced ? 1 : 0.6) * progress.get(),
    transform: [{ translateX: -travel * 0.28 * progress.get() }],
  }));
  const subpageStyle = useAnimatedStyle(() => ({
    opacity: reduced ? progress.get() : 1,
    transform: [{ translateX: travel * (1 - progress.get()) }],
  }));

  const push = (nextPage: Subpage) => {
    setStack((current) => ({
      page: nextPage,
      exiting: false,
      entryId: (current?.entryId ?? 0) + 1,
    }));
    progress.set(width > 0 ? withTiming(1, timing) : 1);
  };
  const pop = () => {
    if (!activeStack || activeStack.exiting) return;
    if (activeStack.page.kind !== 'enum') Keyboard.dismiss();
    if (reduced || width === 0) {
      setStack(null);
      progress.set(width > 0 ? withTiming(0, timing) : 0);
      return;
    }
    const exiting = { ...activeStack, exiting: true };
    const finish = () => setStack((current) => (current === exiting ? null : current));
    setStack(exiting);
    progress.set(
      withTiming(0, timing, (finished) => {
        if (finished) scheduleOnRN(finish);
      }),
    );
  };

  useEffect(() => {
    if (droppedCount > 0) {
      progress.set(0);
    }
  }, [droppedCount, progress]);

  return (
    <BottomSheet
      avoidKeyboard
      backAction={
        activeSubpage ? { accessibilityLabel: t('common.back'), onPress: pop } : undefined
      }
      onClose={onDismiss}
      open
      size="large"
      testID="painting-settings"
      title={activeSubpage ? imageParamLabel(t, activeSubpage.key) : t('painting.settings.title')}
    >
      <View className="min-h-0 flex-1 overflow-hidden" onLayout={onLayout}>
        <Animated.View
          accessibilityElementsHidden={activeSubpage !== null}
          className="min-h-0 flex-1"
          importantForAccessibility={activeSubpage ? 'no-hide-descendants' : 'auto'}
          pointerEvents={activeSubpage ? 'none' : 'auto'}
          style={rootStyle}
        >
          <PaintingSettingsRootPage
            fields={fields}
            gif={gif}
            model={model}
            modeSwitch={modeSwitch}
            onPush={push}
            onReset={onReset}
            onValueChange={onValueChange}
            resolvedMode={resolvedMode}
            values={values}
          />
        </Animated.View>
        {stack && page && field ? (
          <Animated.View
            accessibilityElementsHidden={activeSubpage === null}
            className="absolute inset-0 bg-background dark:bg-popover"
            importantForAccessibility={activeSubpage ? 'auto' : 'no-hide-descendants'}
            key={page.key}
            pointerEvents={activeSubpage ? 'auto' : 'none'}
            style={subpageStyle}
          >
            <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            {page.kind === 'enum' && field.spec.type === 'enum' ? (
              <EnumSelectionPage
                customSize={pairedCustomSize(field.key, fields, gif)}
                field={{ key: field.key, spec: field.spec }}
                onDone={pop}
                onPush={push}
                onValueChange={onValueChange}
                values={values}
              />
            ) : null}
            {page.kind === 'customSize' && field.spec.type === 'size' ? (
              <CustomSizeSubpage
                field={{ key: field.key, spec: field.spec }}
                key={stack.entryId}
                onDone={pop}
                onValueChange={onValueChange}
                pairedKey={page.pairedKey}
                values={values}
              />
            ) : null}
            {page.kind === 'text' && field.spec.type === 'text' ? (
              <TextEditSubpage
                field={{ key: field.key, spec: field.spec }}
                onDone={pop}
                onValueChange={onValueChange}
                resolvedMode={resolvedMode}
                values={values}
              />
            ) : null}
          </Animated.View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

function PaintingSettingsRootPage({
  fields,
  gif,
  model,
  modeSwitch,
  onPush,
  onReset,
  onValueChange,
  resolvedMode,
  values,
}: RootFieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'model' | 'modeSwitch' | 'onReset' | 'resolvedMode'> & {
    fields: readonly ImageParamField[];
    gif: ReturnType<typeof getGifParamConstraints>;
  }) {
  const { t } = useTranslation();
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const { primaryFields, advancedFields, visibleTopFields } = partitionPaintingSettingsFields(
    fields,
    resolvedMode?.mode,
  );
  const defaultValues = reconcileImageParamDraft({}, resolvedMode);
  const hasModifiedValues = fields.some((field) => isFieldModified(field, values, defaultValues));
  const hasInvalidDraft = !isImageParamDraftValid(values, resolvedMode);
  const modifiedAdvancedCount = advancedFields.filter((field) =>
    isFieldModified(field, values, defaultValues),
  ).length;
  const hasInvalidAdvanced = hasInvalidFields(advancedFields, values);
  const showAdvanced = isAdvancedOpen || hasInvalidAdvanced;
  const renderField = (field: ImageParamField) => {
    const spec = field.spec;
    if (
      spec.type === 'size' &&
      fields.some(
        ({ key, spec: candidate }) =>
          key === (spec.pairedEnumKey ?? 'size') && candidate.type === 'enum',
      )
    ) {
      // The paired enum places this row immediately below its own control.
      return null;
    }
    return (
      <PaintingSettingField
        customSize={pairedCustomSize(field.key, fields, gif)}
        field={field}
        gifHint={
          field.key === 'size' && gif.size
            ? 'size'
            : field.key === 'background' && gif.background
              ? 'background'
              : undefined
        }
        isVisualDimension={isVisualDimensionField(field)}
        key={field.key}
        onPush={onPush}
        onValueChange={onValueChange}
        resolvedMode={resolvedMode}
        values={values}
      />
    );
  };

  return (
    <ScrollView
      contentContainerStyle={styles.rootContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {model ? (
        <NavigationRow
          label={t('painting.settings.model')}
          leading={model.icon}
          onPress={model.onPress}
          testID="painting-setting-model"
          value={model.label}
        />
      ) : null}
      {modeSwitch ? (
        <View className="px-6 py-1">
          <Tabs
            items={[
              {
                label: t('painting.mode.default'),
                testID: 'painting-settings-mode-default',
                value: 'default',
              },
              {
                label: t('painting.mode.upscale'),
                testID: 'painting-settings-mode-upscale',
                value: 'upscale',
              },
            ]}
            onValueChange={modeSwitch.onChange}
            testID="painting-settings-mode-tabs"
            value={modeSwitch.value}
          />
        </View>
      ) : null}
      {visibleTopFields.map(renderField)}
      {primaryFields.length > 0 && advancedFields.length > 0 ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showAdvanced }}
            className="min-h-11 flex-row items-center justify-between gap-3 border-border-subtle border-t px-6 active:opacity-70"
            onPress={() => setIsAdvancedOpen(!showAdvanced)}
            testID="painting-settings-advanced-toggle"
          >
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
              <Text className="font-medium text-foreground text-sm">
                {t('painting.settings.advanced')}
              </Text>
              {hasInvalidAdvanced ? (
                <Text className="text-destructive text-xs">{t('painting.settings.needsFix')}</Text>
              ) : modifiedAdvancedCount > 0 ? (
                <Text className="text-muted-foreground text-xs">
                  {t('painting.settings.modifiedCount', { count: modifiedAdvancedCount })}
                </Text>
              ) : null}
            </View>
            <DisclosureChevron expanded={showAdvanced} />
          </Pressable>
          <DisclosureContent animateOnMount={false}>
            {showAdvanced ? (
              <View className="gap-2 pt-2">{advancedFields.map(renderField)}</View>
            ) : null}
          </DisclosureContent>
        </View>
      ) : null}
      {onReset && (hasModifiedValues || hasInvalidDraft) ? (
        <View className="items-center pt-1">
          <Button
            icon={<RotateCcwIcon />}
            onPress={onReset}
            size="sm"
            testID="painting-settings-reset"
            variant="ghost"
          >
            <Button.Label>{t('painting.settings.reset')}</Button.Label>
          </Button>
        </View>
      ) : null}
    </ScrollView>
  );
}

function PaintingSettingField({
  customSize,
  field,
  gifHint,
  isVisualDimension,
  onPush,
  onValueChange,
  resolvedMode,
  values,
}: RootFieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'resolvedMode'> & {
    customSize?: FieldOfType<'size'>;
    field: ImageParamField;
    gifHint?: 'size' | 'background';
    isVisualDimension: boolean;
  }) {
  const { t } = useTranslation();
  const { key, spec } = field;
  const label = imageParamLabel(t, key);
  const value = values[key];
  const testID = `painting-setting-${key}`;

  switch (spec.type) {
    case 'switch':
      return (
        <FieldRow label={label} testID={testID}>
          <Switch
            accessibilityLabel={label}
            onValueChange={(selected) => onValueChange(key, selected)}
            value={Boolean(value ?? spec.default)}
          />
        </FieldRow>
      );
    case 'enum': {
      const options = enumOptions(spec, customSize);
      const isFixed =
        options.length === 0 ||
        (options.length === 1 &&
          (spec.default !== undefined ||
            options[0] === 'auto' ||
            (spec.render === 'chips' && parseImageRatio(options[0]) !== undefined)));
      const current = value ?? spec.default ?? (isFixed ? options[0] : undefined);
      const display = settingsOptionLabel(t, key, String(current ?? 'auto'));

      return (
        <View className="gap-1">
          {isFixed ? (
            <FieldRow label={label} testID={testID}>
              <Text className="min-w-0 shrink text-right text-muted-foreground text-sm">
                {display}
              </Text>
            </FieldRow>
          ) : isVisualDimension ? (
            <RatioStrip
              fieldKey={key}
              label={label}
              onSelect={(option) => {
                if (
                  option === 'custom' &&
                  customSize &&
                  !readCustomSize(customSize, values).formatted
                ) {
                  onPush({ kind: 'customSize', key: customSize.key, pairedKey: key });
                  return;
                }
                onValueChange(key, option);
              }}
              options={options}
              selected={current}
            />
          ) : (
            <NavigationRow
              label={label}
              onPress={() => onPush({ kind: 'enum', key })}
              testID={testID}
              value={display}
            />
          )}
          {current === 'custom' && customSize ? (
            <CustomSizeRow field={customSize} onPush={onPush} values={values} />
          ) : null}
          {gifHint ? (
            <GifFormatHint
              onPress={() => onPush({ kind: 'enum', key: 'outputFormat' })}
              type={gifHint}
            />
          ) : null}
        </View>
      );
    }
    case 'range': {
      const numericValue = Number(value ?? spec.default ?? spec.min);
      if (spec.max <= spec.min || isInlineStepperRange(spec)) {
        return (
          <FieldRow label={label} testID={testID}>
            {spec.max <= spec.min ? (
              <Text className="text-muted-foreground text-sm tabular-nums">{spec.min}</Text>
            ) : (
              <RangeStepper
                field={{ key, spec }}
                label={label}
                onValueChange={onValueChange}
                value={numericValue}
              />
            )}
          </FieldRow>
        );
      }
      return (
        <View className="gap-1 px-6 py-1">
          <View className="flex-row items-center justify-between gap-3">
            <Text className="min-w-0 shrink font-medium text-foreground text-sm">{label}</Text>
            <Text className="text-muted-foreground text-sm tabular-nums">{numericValue}</Text>
          </View>
          <Slider
            accessibilityLabel={label}
            max={spec.max}
            min={spec.min}
            onValueChange={(nextValue) => onValueChange(key, nextValue)}
            step={spec.step ?? 1}
            value={numericValue}
          />
        </View>
      );
    }
    case 'text': {
      const textInvalid = !isTextFieldValid({ key, spec }, value, resolvedMode);
      return (
        <NavigationRow
          invalid={textInvalid}
          label={label}
          onPress={() => onPush({ kind: 'text', key })}
          testID={testID}
          value={
            String(value ?? '').trim() === ''
              ? t('painting.settings.optional')
              : isShortInlineTextKey(key)
                ? String(value)
                : t('painting.settings.filled')
          }
        />
      );
    }
    case 'size':
      return <CustomSizeRow field={{ key, spec }} onPush={onPush} values={values} />;
  }
}

function FieldRow({
  children,
  label,
  testID,
}: {
  children: ReactNode;
  label: string;
  testID: string;
}) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3 px-6" testID={testID}>
      <Text className="min-w-0 shrink font-medium text-foreground text-sm">{label}</Text>
      {children}
    </View>
  );
}

function NavigationRow({
  invalid,
  label,
  leading,
  onPress,
  testID,
  value,
}: {
  invalid?: boolean;
  label: string;
  leading?: ReactNode;
  onPress: () => void;
  testID: string;
  value: string;
}) {
  return (
    <Pressable
      accessibilityLabel={`${label}: ${value}`}
      accessibilityRole="button"
      className="min-h-11 flex-row items-center gap-3 px-6 py-1 active:opacity-70"
      onPress={onPress}
      testID={testID}
    >
      <Text className="max-w-[48%] shrink font-medium text-foreground text-sm">{label}</Text>
      <View className="min-w-0 flex-1 flex-row items-center justify-end gap-2">
        {leading}
        <Text
          className={
            invalid
              ? 'min-w-0 shrink text-right text-destructive text-sm'
              : 'min-w-0 shrink text-right text-muted-foreground text-sm'
          }
        >
          {value}
        </Text>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </View>
    </Pressable>
  );
}

function GifFormatHint({ onPress, type }: { onPress: () => void; type: 'size' | 'background' }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row flex-wrap items-center gap-x-2 px-6">
      <Text className="min-w-0 shrink text-muted-foreground text-xs">
        {type === 'size'
          ? t('painting.settings.gifSizeHint')
          : t('painting.settings.gifBackgroundHint')}
      </Text>
      <Pressable
        accessibilityRole="button"
        className="min-h-8 flex-row items-center gap-1 rounded-full bg-secondary px-2.5 active:opacity-70"
        onPress={onPress}
        testID={`painting-setting-gif-format-hint-${type}`}
      >
        <Text className="font-medium text-foreground text-xs">
          {t('painting.settings.changeFormat')}
        </Text>
        <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" />
      </Pressable>
    </View>
  );
}

function RangeStepper({
  field,
  label,
  onValueChange,
  value,
}: {
  field: FieldOfType<'range'>;
  label: string;
  onValueChange: FieldActions['onValueChange'];
  value: number;
}) {
  const { t } = useTranslation();
  const { min, max, step = 1 } = field.spec;
  const change = (offset: number) => {
    const next = Math.min(max, Math.max(min, value + offset));
    if (next === value) return;
    haptics.selection();
    onValueChange(field.key, next);
  };

  return (
    <View className="shrink-0 flex-row items-center gap-2">
      <StepperButton
        disabled={value <= min}
        icon={<MinusIcon className="size-4 text-foreground" />}
        label={t('painting.settings.decrease', { label })}
        onPress={() => change(-step)}
        testID={`painting-setting-stepper-dec-${field.key}`}
      />
      <Text className="min-w-6 text-center text-foreground text-sm tabular-nums">{value}</Text>
      <StepperButton
        disabled={value >= max}
        icon={<PlusIcon className="size-4 text-foreground" />}
        label={t('painting.settings.increase', { label })}
        onPress={() => change(step)}
        testID={`painting-setting-stepper-inc-${field.key}`}
      />
    </View>
  );
}

function StepperButton({
  disabled,
  icon,
  label,
  onPress,
  testID,
}: {
  disabled: boolean;
  icon: ReactNode;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="size-9 items-center justify-center rounded-full bg-secondary active:opacity-70 disabled:opacity-40"
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      testID={testID}
    >
      {icon}
    </Pressable>
  );
}

function RatioStrip({
  fieldKey,
  label,
  onSelect,
  options,
  selected,
}: {
  fieldKey: CanonicalParamKey;
  label: string;
  onSelect: (option: string) => void;
  options: readonly string[];
  selected: unknown;
}) {
  const { t } = useTranslation();
  const scroller = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const reduced = useLiveReducedMotion();
  const { onLayout, width: viewportWidth } = useLayoutWidth();
  const { onLayout: onTextLayout, width: textWidth } = useLayoutWidth();
  const cards = options.map((option) => ({
    label: optionRatioLabel(fieldKey, option) ?? settingsOptionLabel(t, fieldKey, option),
    option,
    pixels: pixelSizeLabel(fieldKey, option),
  }));
  const hasPixels = cards.some(({ pixels }) => pixels !== undefined);
  const cardWidth = Math.max(hasPixels ? 96 : 72, Math.ceil(textWidth) + 20);
  const selectedIndex = cards.findIndex(({ option }) => option === selected);
  const cardCount = cards.length;

  useEffect(() => {
    if (selectedIndex < 0 || viewportWidth === 0) return;
    // Android scroll offsets are physical. iOS exposes logical offsets in RTL.
    const index =
      I18nManager.isRTL && Platform.OS === 'android'
        ? cardCount - 1 - selectedIndex
        : selectedIndex;
    const start = PAGE_INSET + index * (cardWidth + RATIO_GAP);
    const end = start + cardWidth;
    const currentOffset = offset.current;
    if (start < currentOffset || end > currentOffset + viewportWidth) {
      const x = start < currentOffset ? start : end - viewportWidth;
      scroller.current?.scrollTo({ x, animated: !reduced });
    }
  }, [cardCount, cardWidth, reduced, selectedIndex, viewportWidth]);

  return (
    <View className="gap-2 py-1">
      <Text className="px-6 font-medium text-foreground text-sm">{label}</Text>
      <View
        accessibilityElementsHidden
        className="absolute start-0 top-0 items-start opacity-0"
        importantForAccessibility="no-hide-descendants"
        onLayout={onTextLayout}
        pointerEvents="none"
      >
        {cards.map(({ label: ratio, option, pixels }) => (
          <View key={option}>
            <Text className="font-semibold text-sm tabular-nums">{ratio}</Text>
            {pixels ? <Text className="text-xs tabular-nums">{pixels}</Text> : null}
          </View>
        ))}
      </View>
      <ScrollView
        contentContainerStyle={styles.ratioContent}
        horizontal
        keyboardShouldPersistTaps="handled"
        onLayout={onLayout}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.x;
        }}
        ref={scroller}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        testID={`painting-setting-ratio-strip-${fieldKey}`}
      >
        {cards.map(({ label: ratioLabel, option, pixels }) => {
          const isSelected = option === selected;
          const ratio = parseImageRatio(option);
          return (
            <Pressable
              accessibilityLabel={pixels ? `${ratioLabel} · ${pixels}` : ratioLabel}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              className={
                isSelected
                  ? 'items-center gap-1 rounded-xl border-2 border-border-selected bg-secondary px-2 py-2 active:opacity-70'
                  : 'items-center gap-1 rounded-xl border border-border p-2.5 active:opacity-70'
              }
              key={option}
              onPress={() => onSelect(option)}
              style={{ width: cardWidth }}
              testID={`painting-setting-ratio-${fieldKey}-${option}`}
            >
              <View className="size-10 items-center justify-center">
                <View
                  className={
                    ratio
                      ? isSelected
                        ? 'rounded-sm bg-foreground'
                        : 'rounded-sm border border-foreground/25 bg-foreground/10'
                      : isSelected
                        ? 'rounded-sm border-2 border-foreground'
                        : 'rounded-sm border border-foreground/40'
                  }
                  style={ratio ? ratioShapeSize(ratio, 24 * 24, 34) : styles.dashedShape}
                />
              </View>
              <View className="items-center">
                <Text
                  className={
                    isSelected
                      ? 'font-semibold text-foreground text-sm tabular-nums'
                      : 'font-medium text-foreground text-sm tabular-nums'
                  }
                >
                  {ratioLabel}
                </Text>
                {pixels ? (
                  <Text className="text-muted-foreground text-xs tabular-nums">{pixels}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Equal-area rectangles keep common ratios equally prominent within the shape stage. */
function ratioShapeSize(
  ratio: { height: number; width: number },
  area: number,
  maxSide: number,
): { height: number; width: number } {
  const width = Math.sqrt((area * ratio.width) / ratio.height);
  const height = area / width;
  const scale = Math.min(1, maxSide / width, maxSide / height);
  return { height: Math.max(8, height * scale), width: Math.max(8, width * scale) };
}

function EnumSelectionPage({
  customSize,
  field,
  onDone,
  onPush,
  onValueChange,
  values,
}: RootFieldActions & {
  customSize?: FieldOfType<'size'>;
  field: FieldOfType<'enum'>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const current = values[field.key] ?? field.spec.default;
  const options = enumOptions(field.spec, customSize);
  const select = (value: string | undefined) => {
    if (value === 'custom' && customSize && !readCustomSize(customSize, values).formatted) {
      onPush({ kind: 'customSize', key: customSize.key, pairedKey: field.key });
      return;
    }
    onValueChange(field.key, value);
    onDone();
  };

  return (
    <ScrollView
      contentContainerStyle={styles.selectionContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID={`painting-setting-options-${field.key}`}
    >
      <Section variant="plain">
        {field.spec.default === undefined && !options.includes('auto') ? (
          <Section.RadioItem
            label={t('painting.settings.option.auto')}
            onPress={() => select(undefined)}
            selected={current === undefined}
            testID={`painting-setting-option-${field.key}-auto`}
          />
        ) : null}
        {options.map((option) => (
          <Section.RadioItem
            key={option}
            label={settingsOptionLabel(t, field.key, option)}
            onPress={() => select(option)}
            selected={current === option || (current === undefined && option === 'auto')}
            testID={`painting-setting-option-${field.key}-${option}`}
          />
        ))}
      </Section>
    </ScrollView>
  );
}

function CustomSizeRow({
  field,
  onPush,
  values,
}: Pick<RootFieldActions, 'onPush' | 'values'> & { field: FieldOfType<'size'> }) {
  const { t } = useTranslation();
  const { width, height, formatted } = readCustomSize(field, values);
  const fallback =
    !width && !height ? t('painting.settings.notSet') : t('painting.settings.needsFix');
  return (
    <NavigationRow
      invalid={!formatted}
      label={imageParamLabel(t, field.key)}
      onPress={() =>
        onPush({
          kind: 'customSize',
          key: field.key,
          pairedKey: field.spec.pairedEnumKey ?? 'size',
        })
      }
      testID={`painting-setting-${field.key}`}
      value={formatted ?? fallback}
    />
  );
}

function CustomSizeSubpage({
  field,
  onDone,
  onValueChange,
  pairedKey,
  values,
}: FieldActions & {
  field: FieldOfType<'size'>;
  onDone: () => void;
  pairedKey?: string;
}) {
  const { t } = useTranslation();
  const widthKey = `${field.key}_width`;
  const heightKey = `${field.key}_height`;
  const [width, setWidth] = useState(() => String(values[widthKey] ?? ''));
  const [height, setHeight] = useState(() => String(values[heightKey] ?? ''));
  const { formatted, isWidthValid, isHeightValid } = readCustomSize(field, {
    [widthKey]: width,
    [heightKey]: height,
  });
  const commit = () => {
    if (!formatted) return;
    onValueChange(pairedKey ?? field.spec.pairedEnumKey ?? 'size', 'custom');
    onValueChange(widthKey, width.trim());
    onValueChange(heightKey, height.trim());
    onDone();
  };
  return (
    <ScrollView
      contentContainerStyle={styles.editorContent}
      keyboardShouldPersistTaps="handled"
      testID="painting-setting-custom-size-page"
    >
      <TextField invalid={width.trim() !== '' && !isWidthValid}>
        <TextField.Label>{t('painting.settings.width')}</TextField.Label>
        <Input
          accessibilityLabel={t('painting.settings.width')}
          keyboardType="number-pad"
          onChangeText={setWidth}
          testID="painting-setting-custom-size-width"
          value={width}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <TextField invalid={height.trim() !== '' && !isHeightValid}>
        <TextField.Label>{t('painting.settings.height')}</TextField.Label>
        <Input
          accessibilityLabel={t('painting.settings.height')}
          keyboardType="number-pad"
          onChangeText={setHeight}
          testID="painting-setting-custom-size-height"
          value={height}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <Text className="text-muted-foreground text-sm">
        {t('painting.settings.sizeRange', { max: field.spec.maxSide, min: field.spec.minSide })}
      </Text>
      <Button disabled={!formatted} onPress={commit} testID="painting-setting-custom-size-done">
        <Button.Label>{t('common.done')}</Button.Label>
      </Button>
    </ScrollView>
  );
}

function TextEditSubpage({
  field,
  onDone,
  onValueChange,
  resolvedMode,
  values,
}: FieldActions &
  Pick<PaintingSettingsBottomSheetProps, 'resolvedMode'> & {
    field: FieldOfType<'text'>;
    onDone: () => void;
  }) {
  const { t } = useTranslation();
  const label = imageParamLabel(t, field.key);
  const value = values[field.key];
  const text = String(value ?? '');
  const invalid = !isTextFieldValid(field, value, resolvedMode);
  const multiline = field.spec.multiline;
  return (
    <ScrollView
      contentContainerStyle={styles.editorContent}
      keyboardShouldPersistTaps="handled"
      testID={`painting-setting-text-page-${field.key}`}
    >
      <TextField invalid={invalid}>
        <TextField.Label>{label}</TextField.Label>
        <Input
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={isShortInlineTextKey(field.key) ? 'numbers-and-punctuation' : 'default'}
          multiline={multiline}
          onChangeText={(nextValue) => onValueChange(field.key, nextValue)}
          placeholder={t('painting.settings.optional')}
          testID={`painting-setting-text-input-${field.key}`}
          textAlignVertical={multiline ? 'top' : 'center'}
          value={text}
        />
        <TextField.Error>{t('painting.settings.needsFix')}</TextField.Error>
      </TextField>
      <View className="flex-row justify-end gap-2">
        {text ? (
          <Button
            onPress={() => onValueChange(field.key, '')}
            testID={`painting-setting-text-clear-${field.key}`}
            variant="ghost"
          >
            <Button.Label>{t('common.clear')}</Button.Label>
          </Button>
        ) : null}
        <Button onPress={onDone} testID={`painting-setting-text-done-${field.key}`}>
          <Button.Label>{t('common.done')}</Button.Label>
        </Button>
      </View>
    </ScrollView>
  );
}

function pairedCustomSize(
  key: CanonicalParamKey,
  fields: readonly ImageParamField[],
  gif: ReturnType<typeof getGifParamConstraints>,
): FieldOfType<'size'> | undefined {
  if (key === 'size' && gif.size) return undefined;
  return fields.find(
    (field): field is FieldOfType<'size'> =>
      field.spec.type === 'size' && (field.spec.pairedEnumKey ?? 'size') === key,
  );
}

function enumOptions(spec: FieldOfType<'enum'>['spec'], customSize?: FieldOfType<'size'>) {
  return customSize && !spec.options.includes('custom')
    ? [...spec.options, 'custom']
    : spec.options;
}

function settingsOptionLabel(t: TFunction, key: CanonicalParamKey, value: string): string {
  if (value === 'custom') return t('painting.settings.option.custom');
  if (value === 'auto') return t('painting.settings.option.auto');
  return imageParamOptionLabel(t, key, value);
}

function readCustomSize(field: FieldOfType<'size'>, values: ImageParamDraft) {
  const width = String(values[`${field.key}_width`] ?? '');
  const height = String(values[`${field.key}_height`] ?? '');
  const { minSide, maxSide } = field.spec;
  const isSideValid = (side: string) =>
    side.trim() !== '' && Number(side) >= minSide && Number(side) <= maxSide;
  const isWidthValid = isSideValid(width);
  const isHeightValid = isSideValid(height);
  return {
    width,
    height,
    isWidthValid,
    isHeightValid,
    formatted: isWidthValid && isHeightValid ? formatCustomSizeValue(width, height) : undefined,
  };
}

function isTextFieldValid(
  field: FieldOfType<'text'>,
  value: unknown,
  resolvedMode: ResolvedImageGenerationMode | undefined,
): boolean {
  return isImageParamDraftValid(
    { [field.key]: value },
    {
      mode: resolvedMode?.mode ?? 'generate',
      definition: { supports: { [field.key]: field.spec } },
    },
  );
}

function isFieldModified(
  field: ImageParamField,
  values: ImageParamDraft,
  defaultValues: ImageParamDraft,
): boolean {
  if (field.spec.type === 'size') {
    const pairedKey = field.spec.pairedEnumKey ?? 'size';
    if (values[pairedKey] !== 'custom') return false;
    return (
      values[`${field.key}_width`] !== undefined || values[`${field.key}_height`] !== undefined
    );
  }
  const current = values[field.key];
  const baseline = defaultValues[field.key];
  if (field.spec.type === 'text') return String(current ?? '') !== String(baseline ?? '');
  return (current ?? baseline) !== baseline;
}

function hasInvalidFields(subset: readonly ImageParamField[], values: ImageParamDraft): boolean {
  if (subset.length === 0) return false;
  const subsetDraft: ImageParamDraft = {};
  const supports: Partial<Record<CanonicalParamKey, ImageParamField['spec']>> = {};
  for (const field of subset) {
    supports[field.key] = field.spec;
    if (field.key in values) subsetDraft[field.key] = values[field.key];
    if (field.spec.type === 'size') {
      const widthKey = `${field.key}_width`;
      const heightKey = `${field.key}_height`;
      if (widthKey in values) subsetDraft[widthKey] = values[widthKey];
      if (heightKey in values) subsetDraft[heightKey] = values[heightKey];
    }
  }
  return !isImageParamDraftValid(subsetDraft, {
    mode: 'generate',
    definition: { supports },
  });
}

const styles = StyleSheet.create({
  dashedShape: { borderStyle: 'dashed', height: 24, width: 24 },
  editorContent: { gap: 16, padding: PAGE_INSET },
  ratioContent: { gap: RATIO_GAP, paddingHorizontal: PAGE_INSET },
  rootContent: { gap: 8, paddingBottom: 24, paddingTop: 12 },
  selectionContent: { paddingBottom: 24, paddingTop: 8 },
});
