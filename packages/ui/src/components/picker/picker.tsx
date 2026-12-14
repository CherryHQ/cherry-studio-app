import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { type ReactNode, use, useMemo } from 'react';
import { type AccessibilityState, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { cn } from '../../utils';
import { Image, type ImageProps } from '../image';
import { Spinner } from '../loading/spinner';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { AudioOptions } from './audio-options';
import { PickerInset } from './picker-inset';
import { OverlayList, useOptionFocus } from './use-overlay-picker-sheet';

export type PickerSearchProps = { children: ReactNode } & (
  | { placement: 'toolbar'; trailing?: ReactNode }
  | { placement: 'screen' | 'embedded' | 'sheet'; trailing?: never }
);

function Search({ children, placement, trailing }: PickerSearchProps) {
  if (placement === 'toolbar') {
    return (
      <View className="flex-row items-center gap-2 px-5 pb-2">
        <ContentStack size="remaining">{children}</ContentStack>
        {trailing}
      </View>
    );
  }
  return (
    <View
      className={
        placement === 'screen' ? 'px-4 pb-2' : placement === 'sheet' ? 'px-4 pt-1 pb-2' : undefined
      }
    >
      {children}
    </View>
  );
}

function Filters({ children, search }: { children: ReactNode; search: ReactNode }) {
  if (Platform.OS === 'ios') {
    return (
      <>
        {search}
        <View className="gap-3 px-4 pb-3">{children}</View>
      </>
    );
  }
  return (
    <View className="gap-3 px-4 py-3">
      {search}
      {children}
    </View>
  );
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
        'flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-secondary-active disabled:opacity-50',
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
  label: string;
  icon: ReactNode;
  onPress: () => void;
  selected: boolean;
};

function Choice({ label, icon, selected, onPress }: PickerChoiceProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className="min-h-12 flex-row items-center gap-3 px-6 active:opacity-60"
      onPress={onPress}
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
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={multiple ? 'checkbox' : 'button'}
      accessibilityState={multiple ? { checked: selected, disabled } : { selected, disabled }}
      className={cn(
        'flex-row items-center gap-3 active:bg-secondary-active dark:active:bg-secondary-active/50',
        compact ? 'min-h-11 py-2' : 'min-h-14 py-2.5',
        contentInset === 'default' && 'px-5',
        selected && 'bg-secondary',
        disabled && !description && 'opacity-40',
      )}
      disabled={disabled}
      onPress={onPress}
      style={inset === undefined ? undefined : { paddingRight: inset }}
    >
      <View className={cn('h-6 justify-center', compact ? 'w-6' : 'w-7')}>
        {renderIcon?.(compact ? 24 : 28)}
      </View>
      <ContentStack gap="detail" size="remaining">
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
        {badges ? <Inline gap="tight">{badges}</Inline> : null}
      </ContentStack>
      {trailing ?? (
        <View className="size-6 shrink-0 items-center justify-center">
          {multiple || selected ? indicator : null}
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
      className="rounded-xl active:bg-secondary-active disabled:opacity-40"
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
  Filters,
  Group,
  InsetList,
  List,
  Notice,
  Option,
  Result,
  Search,
};
