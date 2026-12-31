import { Input } from '@ui/components/input';
import type { InputTextProps } from '@ui/components/input/input.types';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import type { PropsWithChildren } from 'react';
import { ScrollView, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

export function SheetBody({
  children,
  layout = 'question',
}: PropsWithChildren<{ layout?: 'question' | 'approval' }>) {
  const question = layout === 'question';
  return (
    <ScrollView
      className="min-h-0 flex-1"
      contentContainerClassName={question ? 'gap-4 px-5 pb-4' : 'gap-4 px-5 pt-2 pb-4'}
      keyboardDismissMode={question ? 'on-drag' : undefined}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

export function Answer({
  control,
  label,
  description,
  disabled,
  selected,
  onPress,
}: {
  control: 'checkbox' | 'radio';
  label: string;
  description?: string;
  disabled: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityRole={control}
      accessibilityState={{ checked: selected, disabled }}
      className="active:opacity-70"
      contentClassName={`min-h-13 flex-row items-center gap-3 rounded-xl border px-4 py-3 ${selected ? 'border-border-selected bg-secondary' : 'border-border bg-card'}`}
      disabled={disabled}
      onPress={onPress}
    >
      <ContentStack gap="detail" size="remaining">
        <Typography.Body emphasis="medium">{label}</Typography.Body>
        {description ? <Typography.Compact tone="subtle">{description}</Typography.Compact> : null}
      </ContentStack>
      <SelectionIndicator control={control} selected={selected} />
    </TactilePressable>
  );
}

/** Keep outside SheetBody so the keyboard shrinks the list and leaves the response visible. */
export function Response(props: Omit<InputTextProps, 'className' | 'style' | 'variant'>) {
  const fieldStyle = useResolveClassNames('min-h-13 rounded-xl px-4');
  return (
    <View className="px-5 pb-3">
      <Input {...props} style={fieldStyle} />
    </View>
  );
}
