import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { type ReactNode, use, useMemo } from 'react';
import { type AccessibilityState, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Ellipse, Line, Path } from 'react-native-svg';

import { ContentStack, Inline } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { cn } from '../../utils/cn';
import { pressSurface } from '../../utils/press-surface';
import { useThemeColor } from '../../utils/use-theme-color';
import { Image, type ImageProps } from '../image';
import { Spinner } from '../loading/spinner';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { AudioOptions } from './audio-options';
import { PickerInset } from './picker-inset';
import { OverlayList, useOptionFocus } from './use-overlay-picker-sheet';

const searchPlacementClassNames = {
  embedded: undefined,
  screen: 'px-4 pb-3',
  sheet: 'px-5 pt-0.5 pb-3',
  toolbar: 'px-5 pb-3',
} as const;

export type PickerSearchPlacement = keyof typeof searchPlacementClassNames;

export type PickerSearchProps = {
  children: ReactNode;
  placement: PickerSearchPlacement;
  trailing?: ReactNode;
};

function Search({ children, placement, trailing }: PickerSearchProps) {
  const paddingClassName = searchPlacementClassNames[placement];
  if (placement === 'toolbar' || trailing !== undefined) {
    return (
      <View className={cn('flex-row flex-wrap items-center gap-2.5', paddingClassName)}>
        <View className="min-w-48 flex-1">{children}</View>
        {trailing ? <View className="max-w-full shrink-0">{trailing}</View> : null}
      </View>
    );
  }
  return <View className={paddingClassName}>{children}</View>;
}

function List({ children, description }: { children: ReactNode; description?: string }) {
  return (
    <ScrollView
      className="min-h-0 flex-1"
      contentContainerClassName="px-4 pt-2 pb-4"
      showsVerticalScrollIndicator={false}
    >
      {description ? (
        <Text className="px-3 pb-3 text-sm text-muted-foreground">{description}</Text>
      ) : null}
      {children}
    </ScrollView>
  );
}

/** When bodyInset is none this list consumes the safe bottom edge. */
function InsetList({ children }: { children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: bottom + layoutSpacing.listBottomPadding,
    }),
    [bottom],
  );
  return (
    <ScrollView
      contentContainerClassName="gap-1"
      contentContainerStyle={contentContainerStyle}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <View className="items-center justify-center px-6 py-8">
      <Typography.Body align="center" tone="muted">
        {children}
      </Typography.Body>
    </View>
  );
}

export type PickerOptionProps = {
  layout?: 'default' | 'compact';
  label?: string;
  accessibilityLabel: string;
  accessibilityState: Pick<AccessibilityState, 'busy' | 'disabled' | 'selected'>;
  description?: string;
  icon: ReactNode;
  index: number;
  busyIndicator?: ReactNode;
  numberOfLines?: number;
  onPress: () => void;
  testID?: string;
};

function Option({
  accessibilityLabel,
  label,
  layout,
  accessibilityState,
  description,
  icon,
  index,
  busyIndicator,
  numberOfLines,
  onPress,
  testID,
}: PickerOptionProps) {
  const ref = useOptionFocus(index);
  const compact = layout === 'compact';
  return (
    <Pressable
      accessibilityHint={compact ? undefined : description}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      className={cn(
        'flex-row items-center gap-3 px-3 py-2 active:bg-secondary-active disabled:opacity-40',
        pressSurface.list.itemRadiusClassName,
        compact ? 'min-h-12' : 'min-h-14',
      )}
      disabled={accessibilityState.disabled}
      onPress={onPress}
      ref={ref}
      testID={testID}
    >
      {icon}
      <ContentStack gap={compact ? undefined : 'detail'} size="remaining">
        <Typography.Body numberOfLines={numberOfLines}>
          {label ?? accessibilityLabel}
        </Typography.Body>
        {description ? (
          compact ? (
            <Typography.Description>{description}</Typography.Description>
          ) : (
            <Typography.Caption>{description}</Typography.Caption>
          )
        ) : null}
      </ContentStack>
      {accessibilityState.selected ? <CheckIcon className="size-5 text-primary" /> : null}
      {accessibilityState.busy ? busyIndicator : null}
    </Pressable>
  );
}

export type PickerChoiceProps = {
  disabled?: boolean;
  label: string;
  icon: ReactNode;
  onPress: () => void;
  selected: boolean;
};

function Choice({ disabled = false, label, icon, selected, onPress }: PickerChoiceProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      className="min-h-12 flex-row items-center gap-3 px-6 active:opacity-60"
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
    >
      {icon}
      <Typography.Body fit="remaining" numberOfLines={2}>
        {label}
      </Typography.Body>
      {selected ? <CheckIcon className="size-5 shrink-0 text-foreground" /> : null}
    </Pressable>
  );
}

type GroupInsets = { contentInset: 'default' | 'none'; trailingInset?: number };

export type PickerGroupProps = GroupInsets & {
  children?: ReactNode;
  isFirstGroup: boolean;
  title: string;
};

function Group({ children, contentInset, isFirstGroup, title, trailingInset }: PickerGroupProps) {
  const inset = trailingInset ?? use(PickerInset);
  return (
    <View
      className={cn(
        children ? 'gap-2 pb-2' : 'pb-1',
        contentInset === 'default' && 'px-5',
        isFirstGroup ? 'pt-1' : 'pt-3',
      )}
      style={children && inset !== undefined ? { paddingRight: inset } : undefined}
    >
      <Typography.Caption emphasis="medium">{title}</Typography.Caption>
      {children}
    </View>
  );
}

export type PickerResultProps = GroupInsets & {
  accessibilityLabel: string;
  badges?: ReactNode;
  density: 'compact' | 'default';
  description?: string;
  disabled: boolean;
  expandDescription?: boolean;
  indicator?: ReactNode;
  label: string;
  multiple: boolean;
  onPress: () => void;
  renderIcon?: (size: number) => ReactNode;
  selected: boolean;
  trailing?: ReactNode;
};

function Result({
  accessibilityLabel,
  badges,
  contentInset,
  density,
  description,
  disabled,
  expandDescription,
  indicator,
  label,
  multiple,
  onPress,
  renderIcon,
  selected,
  trailing,
  trailingInset,
}: PickerResultProps) {
  const inset = trailingInset ?? use(PickerInset);
  const compact = density === 'compact';
  const hasDefaultInset = contentInset === 'default';
  const outerRightPadding =
    hasDefaultInset && inset !== undefined
      ? Math.max(0, Math.min(inset, Math.max(pressSurface.list.insetX, inset - 12)))
      : undefined;
  const innerRightPadding =
    outerRightPadding !== undefined ? Math.max(0, inset! - outerRightPadding) : inset;

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={multiple ? 'checkbox' : 'button'}
      accessibilityState={multiple ? { checked: selected, disabled } : { selected, disabled }}
      className={cn(
        hasDefaultInset ? pressSurface.list.itemInsetClassName : 'py-0.5',
        disabled && !description && 'opacity-40',
      )}
      disabled={disabled}
      onPress={onPress}
      style={outerRightPadding === undefined ? undefined : { paddingRight: outerRightPadding }}
    >
      {({ pressed }) => (
        <View
          className={cn(
            'flex-row items-center gap-3',
            pressSurface.list.itemRadiusClassName,
            compact ? 'min-h-10 py-1.5' : 'min-h-13 py-2',
            hasDefaultInset && 'px-3',
            selected && 'bg-secondary',
            pressed && 'bg-secondary-active dark:bg-secondary-active/50',
          )}
          collapsable={false}
          style={innerRightPadding === undefined ? undefined : { paddingRight: innerRightPadding }}
        >
          <View className={cn('h-6 justify-center', compact ? 'w-6' : 'w-7')}>
            {renderIcon?.(compact ? 24 : 28)}
          </View>
          <ContentStack gap={compact ? 'detail' : 'tight'} size="remaining">
            <Text
              className={cn(
                disabled && description ? 'text-muted-foreground' : 'text-foreground',
                compact ? 'text-sm' : 'text-base',
                selected ? 'font-semibold' : 'font-medium',
              )}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {label}
            </Text>
            {description ? (
              <Typography.Caption numberOfLines={expandDescription ? undefined : 1}>
                {description}
              </Typography.Caption>
            ) : null}
            {badges ? (
              <Inline gap="snug" wrap>
                {badges}
              </Inline>
            ) : null}
          </ContentStack>
          {trailing ?? (
            <View className="size-6 shrink-0 items-center justify-center">
              {multiple || selected ? indicator : null}
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <View className="min-h-0 flex-1 gap-4 px-4 pt-2">{children}</View>;
}

function Options({ empty, children }: { empty: boolean; children: ReactNode }) {
  return (
    <ScrollView
      contentContainerClassName={empty ? 'grow justify-center px-6 py-8' : 'pt-2'}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

function Artwork({ source, size }: Pick<ImageProps, 'source'> & { size?: 'menu' | 'panel' }) {
  return (
    <Image
      className={size === 'menu' ? 'size-5' : 'size-12'}
      contentFit="contain"
      source={source}
    />
  );
}

function EmptyTrayArtwork() {
  const [outline, surface, well, shadow] = useThemeColor([
    'foreground-tertiary',
    'card',
    'secondary',
    'secondary-active',
  ]);
  return (
    <Svg
      accessibilityElementsHidden
      accessible={false}
      fill="none"
      height={48}
      importantForAccessibility="no-hide-descendants"
      viewBox="0 0 68 48"
      width={68}
    >
      <Ellipse cx={34} cy={42.5} fill={shadow} fillOpacity={0.55} rx={20} ry={2.8} />
      <Path
        d="M 19 10 H 49 C 51.2 10 52.8 11.3 53.5 13.3 L 56 25 H 12 L 14.5 13.3 C 15.2 11.3 16.8 10 19 10 Z"
        fill={well}
        stroke={outline}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.6}
      />
      <Line
        stroke={outline}
        strokeDasharray="3 3"
        strokeLinecap="round"
        strokeOpacity={0.32}
        strokeWidth={1.2}
        x1={18}
        x2={50}
        y1={20.5}
        y2={20.5}
      />
      <Path
        d="M 12 25 H 23.5 C 25 25 26 30 29.5 30 H 38.5 C 42 30 43 25 44.5 25 H 56 V 33 C 56 35.76 53.76 38 51 38 H 17 C 14.24 38 12 35.76 12 33 V 25 Z"
        fill={surface}
        stroke={outline}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.6}
      />
    </Svg>
  );
}

function Empty({
  accessibilityLabel,
  action,
  testID,
}: {
  accessibilityLabel: string;
  action?: ReactNode;
  testID?: string;
}) {
  return (
    <View
      accessibilityLabel={action ? undefined : accessibilityLabel}
      accessible={!action}
      className="min-h-28 items-center justify-center gap-3 rounded-2xl border-continuous border border-dashed border-border-strong/60 px-6 py-5"
      testID={testID}
    >
      {action ? (
        <View accessibilityLabel={accessibilityLabel} accessible>
          <EmptyTrayArtwork />
        </View>
      ) : (
        <EmptyTrayArtwork />
      )}
      {action}
    </View>
  );
}

function Status({ loading, label, testID }: { loading: boolean; label: string; testID?: string }) {
  if (loading) {
    return (
      <View
        accessibilityState={{ busy: true }}
        className="min-h-11 flex-row items-center gap-2.5 py-2"
        testID={testID}
      >
        <Spinner accessibilityLabel={label} accessibilityRole="progressbar" size="sm" />
        <Typography.Description fit="remaining">{label}</Typography.Description>
      </View>
    );
  }
  return (
    <View className="min-h-10 justify-center py-2" testID={testID}>
      <Typography.Description>{label}</Typography.Description>
    </View>
  );
}

function Radio({
  label,
  icon,
  disabled,
  onPress,
  selected,
  testID,
}: PickerChoiceProps & { disabled: boolean; testID?: string }) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      className="rounded-xl border-continuous active:bg-secondary-active disabled:opacity-40"
      contentClassName="min-h-14 flex-row items-center gap-3 px-3 py-2"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      {icon}
      <Typography.Body fit="remaining" ellipsizeMode="middle" numberOfLines={1}>
        {label}
      </Typography.Body>
      {selected ? <CheckIcon className="size-5 text-foreground" /> : null}
    </TactilePressable>
  );
}

function Feedback({ children }: { children: ReactNode }) {
  return <View className="gap-2 px-3 py-2">{children}</View>;
}
function Help({ children }: { children: string }) {
  return <Text className="px-3 py-2 text-sm text-muted-foreground">{children}</Text>;
}

export const Picker = {
  AudioOptions,
  OverlayList,
  Radio,
  Feedback,
  Help,
  Status,
  Options,
  Panel,
  Artwork,
  Choice,
  Empty,
  Group,
  InsetList,
  List,
  Notice,
  Option,
  Result,
  Search,
};
