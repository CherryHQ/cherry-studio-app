import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import type { PropsWithChildren, ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { Inline } from '../../../layout/content-stack';
import { Button } from '../../button';
import { DisclosureChevron, DisclosureContent } from '../../disclosure';
import { Slider } from '../../slider';
import { Stepper, type StepperProps } from '../../slider/stepper';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import { isInlineStepperRange } from '../range';

const formSpacing = {
  settings: 'gap-2 pt-3 pb-6',
  options: 'pt-2 pb-6',
  editor: 'gap-4 p-6',
};

export function Form({
  children,
  variant = 'settings',
  testID,
}: PropsWithChildren<{ variant?: keyof typeof formSpacing; testID?: string }>) {
  return (
    <ScrollView
      contentContainerClassName={formSpacing[variant]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={variant === 'editor' ? undefined : false}
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

export function Mode({ children }: PropsWithChildren) {
  return <View className="px-6 py-1">{children}</View>;
}

export function Advanced({
  children,
  expanded,
  label,
  error,
  detail,
  onPress,
  testID,
}: PropsWithChildren<{
  expanded: boolean;
  label: string;
  error?: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
}>) {
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 flex-row items-center justify-between gap-3 border-border-subtle border-t px-6 active:opacity-70"
        onPress={onPress}
        testID={testID}
      >
        <Inline gap="compact" size="remaining" wrap>
          <Typography.Compact emphasis="medium">{label}</Typography.Compact>
          {error ? (
            <Typography.Caption tone="destructive">{error}</Typography.Caption>
          ) : detail ? (
            <Typography.Caption>{detail}</Typography.Caption>
          ) : null}
        </Inline>
        <DisclosureChevron expanded={expanded} />
      </Pressable>
      <DisclosureContent animateOnMount={false}>
        {expanded ? <View className="gap-2 pt-2">{children}</View> : null}
      </DisclosureContent>
    </View>
  );
}

export function Reset({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <View className="items-center pt-1">
      <Button icon={<RotateCcwIcon />} onPress={onPress} size="sm" testID={testID} variant="ghost">
        <Button.Label>{label}</Button.Label>
      </Button>
    </View>
  );
}

export function Field({
  children,
  label,
  testID,
}: {
  children: ReactNode;
  label: string;
  testID?: string;
}) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3 px-6" testID={testID}>
      <Typography.Compact emphasis="medium" fit="compress">
        {label}
      </Typography.Compact>
      {children}
    </View>
  );
}

export function NavigationRow({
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
  testID?: string;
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
      <Inline gap="compact" justify="end" size="remaining">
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
        <Glyph icon={ChevronRightIcon} tone="muted" fixed />
      </Inline>
    </Pressable>
  );
}

export function Hint({
  label,
  actionLabel,
  onPress,
  testID,
}: {
  label: string;
  actionLabel: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-2 px-6">
      <Typography.Caption fit="compress">{label}</Typography.Caption>
      <Pressable
        accessibilityRole="button"
        className="min-h-8 flex-row items-center gap-1 rounded-full bg-secondary px-2.5 active:opacity-70"
        onPress={onPress}
        testID={testID}
      >
        <Typography.Caption emphasis="medium" tone="default">
          {actionLabel}
        </Typography.Caption>
        <Glyph icon={ChevronRightIcon} size="indicator" tone="muted" fixed />
      </Pressable>
    </View>
  );
}

export function Range({
  label,
  testID,
  ...control
}: StepperProps & { label: string; testID?: string }) {
  const { min, max, step, value, onValueChange } = control;
  if (max <= min || isInlineStepperRange(control)) {
    return (
      <Field label={label} testID={testID}>
        {max <= min ? (
          <Typography.Description format="numeric">{min}</Typography.Description>
        ) : (
          <Stepper {...control} />
        )}
      </Field>
    );
  }
  return (
    <View className="gap-1 px-6 py-1">
      <Inline gap="item" justify="between">
        <Typography.Compact emphasis="medium" fit="compress">
          {label}
        </Typography.Compact>
        <Typography.Description format="numeric">{value}</Typography.Description>
      </Inline>
      <Slider
        accessibilityLabel={label}
        max={max}
        min={min}
        onValueChange={onValueChange}
        step={step ?? 1}
        value={value}
      />
    </View>
  );
}
