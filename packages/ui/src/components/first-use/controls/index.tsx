import { Button } from '@ui/components/button';
import { ContentState } from '@ui/components/content-state';
import { Input } from '@ui/components/input';
import { Section } from '@ui/components/section';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { TextField } from '@ui/components/text-field';
import { Typography } from '@ui/components/typography';
import { cn } from '@ui/utils/cn';
import { Fragment, type ReactNode } from 'react';
import { Pressable, View, type TextInputProps } from 'react-native';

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
      variant={variant === 'primary' ? 'default' : variant === 'secondary' ? 'secondary' : 'ghost'}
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
        className="items-center justify-center px-1 py-0.5 active:opacity-60"
        disabled={disabled}
        hitSlop={12}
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

export type OnboardingQuietActionItem = {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  testID?: string;
};

export function OnboardingQuietActions({
  actions,
}: {
  actions: readonly OnboardingQuietActionItem[];
}) {
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-x-3 gap-y-1">
      {actions.map((action, index) => (
        <Fragment key={action.testID ?? action.label}>
          {index > 0 ? <View aria-hidden className="h-3 w-px bg-border" /> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: Boolean(action.disabled) }}
            className={cn('py-0.5', action.disabled ? 'opacity-40' : 'active:opacity-60')}
            disabled={action.disabled}
            hitSlop={12}
            onPress={action.onPress}
            testID={action.testID}
          >
            <Typography.Caption className="text-[12px] leading-4">
              {action.label}
            </Typography.Caption>
          </Pressable>
        </Fragment>
      ))}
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
