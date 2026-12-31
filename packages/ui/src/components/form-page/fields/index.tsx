import { Image, type ImageProps } from '@ui/components/image';
import { Input } from '@ui/components/input';
import type { InputTextProps } from '@ui/components/input/input.types';
import { Spinner } from '@ui/components/loading/spinner';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import type { PropsWithChildren, ReactNode } from 'react';
import { Text, View } from 'react-native';

export function FieldLabel({ children }: PropsWithChildren) {
  return <View className="px-3">{children}</View>;
}

export function ErrorMessage({ children }: { children: string }) {
  return (
    <Text accessibilityLiveRegion="polite" className="px-3 text-sm text-error">
      {children}
    </Text>
  );
}

export function TextArea(
  props: Pick<
    InputTextProps,
    'accessibilityLabel' | 'value' | 'onChangeText' | 'placeholder' | 'testID'
  >,
) {
  return (
    <Input
      {...props}
      className="min-h-36 px-4 py-3 text-base text-foreground"
      multiline
      multilineMode="autoGrow"
      variant="bare"
    />
  );
}

export function Preview({
  accessibilityLabel,
  source,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  source: ImageProps['source'];
  onPress: () => void;
  testID?: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="imagebutton"
      hitSlop={6}
      onPress={onPress}
      testID={testID}
    >
      <Image
        className="h-13 w-9 rounded-md border border-border bg-background"
        contentFit="cover"
        source={source}
      />
    </TactilePressable>
  );
}

export function Consent({ children }: { children: string }) {
  return <Text className="px-2 text-center text-xs text-muted-foreground">{children}</Text>;
}

export function Submitting({ title, description }: { title: string; description: string }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: true }}
      className="min-h-44 items-center justify-center gap-4 py-6"
    >
      <Spinner accessibilityLabel={title} size="default" />
      <ContentStack gap="compact">
        <Typography.Body align="center" emphasis="medium">
          {title}
        </Typography.Body>
        <Typography.Description align="center">{description}</Typography.Description>
      </ContentStack>
    </View>
  );
}

export function Result({
  icon,
  description,
  children,
}: PropsWithChildren<{ icon: ReactNode; description: string | null }>) {
  return (
    <View accessibilityLiveRegion="polite" className="items-center gap-4 py-4">
      {icon}
      <Text className="text-center text-sm leading-6 text-muted-foreground">{description}</Text>
      {children}
    </View>
  );
}

export function Reference({ children }: PropsWithChildren) {
  return <View className="w-full gap-1 rounded-lg bg-secondary px-4 py-3">{children}</View>;
}
