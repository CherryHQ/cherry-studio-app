import type { LucideIconProps } from '@cherrystudio/app-icons';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import type { ComponentType, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

export function ToolbarSwitcher({
  onPress,
  icon: Icon,
  accessibilityLabel,
  testID,
}: {
  onPress: () => void;
  icon: ComponentType<LucideIconProps>;
  accessibilityLabel: string;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      className="size-10 shrink-0 flex-row items-center justify-center gap-0.5 rounded-full active:opacity-60"
      hitSlop={2}
      onPress={onPress}
      testID={testID}
    >
      <Icon className="size-4.5 text-foreground" strokeWidth={1.8} />
      <ChevronDownIcon className="size-2.5 text-foreground" strokeWidth={1.8} />
    </Pressable>
  );
}

export function ToolbarIdentity({
  onPress,
  name,
  accessibilityLabel,
  testID,
  renderAvatar,
  badge,
}: {
  onPress?: () => void;
  name: string;
  accessibilityLabel?: string;
  testID?: string;
  renderAvatar: (size: number) => ReactNode;
  badge?: ReactNode;
}) {
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessible
      accessibilityLabel={accessibilityLabel ?? name}
      accessibilityRole={onPress ? 'button' : 'text'}
      onPress={onPress}
      hitSlop={onPress ? 8 : undefined}
      className={`min-h-10 max-w-56 min-w-0 shrink flex-row items-center gap-2 rounded-full px-3 py-1${onPress ? ' active:opacity-60' : ''}`}
      testID={testID}
    >
      {renderAvatar(24)}
      <View className="min-w-0 shrink flex-row items-center gap-1.5">
        <Text
          className="min-w-0 shrink font-medium text-base text-foreground"
          ellipsizeMode="tail"
          maxFontSizeMultiplier={1.2}
          numberOfLines={1}
        >
          {name}
        </Text>
        {badge}
      </View>
    </Container>
  );
}
