import type { ReactNode } from 'react';
import { Pressable, View, type TextInputProps } from 'react-native';

import { Button } from '../button';
import { ContentState } from '../content-state';
import { Input } from '../input';
import { Section } from '../section';
import { SelectionIndicator } from '../selection-indicator';
import { TextField } from '../text-field';
import { Typography } from '../typography';

/** Page-specific language and composition over shared product controls. */
export function OnboardingButton({
  variant = 'primary',
  ...props
}: {
  children: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
  testID?: string;
  variant?: 'primary' | 'secondary' | 'text';
}) {
  return (
    <Button
      {...props}
      size="lg"
      variant={variant === 'primary' ? 'default' : variant === 'secondary' ? 'outline' : 'ghost'}
    />
  );
}

export function OnboardingChoice({
  checked,
  title,
  ...props
}: {
  checked: boolean;
  description?: string;
  disabled?: boolean;
  onPress: () => void;
  title: string;
  testID?: string;
}) {
  return (
    <Section.Item
      {...props}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      label={title}
      density="comfortable"
      inset="none"
      showChevron={false}
      trailing={
        <SelectionIndicator control="checkbox" disabled={props.disabled} selected={checked} />
      }
    />
  );
}

export function OnboardingOption({
  children,
  title,
  ...props
}: {
  children?: ReactNode;
  description?: string;
  disabled?: boolean;
  onPress: () => void;
  title: string;
  testID?: string;
}) {
  return (
    <Section.Item
      {...props}
      density="comfortable"
      inset="none"
      label={title}
      leading={children}
      showChevron
    />
  );
}

export function OnboardingLink({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Button accessibilityRole="link" onPress={onPress} variant="link">
      {children}
    </Button>
  );
}

export function OnboardingField({
  label,
  editable,
  ...props
}: Omit<TextInputProps, 'secureTextEntry' | 'value'> & { label: string; value: string }) {
  return (
    <TextField disabled={editable === false} label={label}>
      <Input {...props} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} />
    </TextField>
  );
}

export function OnboardingConsent({
  accessibilityLabel,
  checked,
  children,
  controlTestID,
  disabled,
  onPress,
}: {
  accessibilityLabel: string;
  checked: boolean;
  children: ReactNode;
  controlTestID?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View className="flex-row items-center justify-center gap-1.5">
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled }}
        className="min-h-11 items-center justify-center px-1 active:opacity-60"
        disabled={disabled}
        hitSlop={6}
        onPress={onPress}
        testID={controlTestID}
      >
        <SelectionIndicator
          className="size-5"
          control="checkbox"
          disabled={disabled}
          selected={checked}
        />
      </Pressable>
      <Typography.Caption className="leading-5" fit="shrink">
        {children}
      </Typography.Caption>
    </View>
  );
}

export function OnboardingQuietAction({
  children,
  disabled,
  onPress,
  testID,
}: {
  children: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <View className="items-center">
      <Button
        disabled={disabled}
        hitSlop={10}
        onPress={onPress}
        size="inline"
        testID={testID}
        variant="ghost"
      >
        <Typography.Caption className="text-[11px]">{children}</Typography.Caption>
      </Button>
    </View>
  );
}

export function OnboardingMessage({ children, loading }: { children: string; loading?: boolean }) {
  return (
    <View className="py-6">
      {loading ? (
        <ContentState.Loading layout="leading" title={children} />
      ) : (
        <ContentState.Empty layout="leading" title={children} />
      )}
    </View>
  );
}
