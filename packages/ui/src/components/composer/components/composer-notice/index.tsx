import { Button } from '@ui/components/button';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

function Notice({
  children,
  variant,
}: {
  children: string;
  variant: 'readonly' | 'limit' | 'failure';
}) {
  if (variant === 'readonly') {
    return (
      <Text accessibilityLiveRegion="polite" className="px-4 py-2 text-sm text-muted-foreground">
        {children}
      </Text>
    );
  }
  if (variant === 'failure') {
    return (
      <Text accessibilityRole="alert" className="px-5 py-2 text-error">
        {children}
      </Text>
    );
  }
  return <Text className="px-4 text-sm text-error">{children}</Text>;
}

function Retry({
  title,
  description,
  label,
  onPress,
  disabled,
}: {
  title: string;
  description: string;
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <View className="gap-2 px-4 py-2">
      <Typography.Compact accessibilityLiveRegion="polite">{title}</Typography.Compact>
      <Typography.Description>{description}</Typography.Description>
      <Button disabled={disabled} onPress={onPress} size="sm" variant="secondary">
        {label}
      </Button>
    </View>
  );
}

type DeliveryProps = { label: string } & (
  | { state: 'delivered' | 'error' }
  | {
      state: 'undelivered';
      detailsHint: string;
      onDetails: () => void;
      testID?: string;
      children: ReactNode;
    }
);

function Delivery(props: DeliveryProps) {
  return (
    <View className="mx-3 mb-1.5 min-h-9 flex-row items-center gap-2 rounded-2xl border border-border/40 bg-card px-3">
      {props.state === 'undelivered' ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityHint={props.detailsHint}
            className="min-w-0 flex-1 flex-row items-center gap-2 py-1.5"
            onPress={props.onDetails}
            testID={props.testID}
          >
            <View className="size-2 shrink-0 rounded-full bg-destructive" />
            <Typography.Compact numberOfLines={1} fit="remaining">
              {props.label}
            </Typography.Compact>
          </Pressable>
          <Inline gap="tight" size="fixed">
            {props.children}
          </Inline>
        </>
      ) : (
        <>
          <View
            className={
              props.state === 'delivered'
                ? 'size-2 shrink-0 rounded-full bg-success'
                : 'size-2 shrink-0 rounded-full bg-destructive'
            }
          />
          <Typography.Description
            accessibilityLiveRegion={props.state === 'error' ? 'polite' : undefined}
            fit="remaining"
            numberOfLines={1}
          >
            {props.label}
          </Typography.Description>
        </>
      )}
    </View>
  );
}

function Transfer({
  progress,
  label,
  onPress,
}: {
  progress?: string;
  label: string;
  onPress: () => void;
}) {
  if (!progress) {
    return (
      <View className="flex-row items-center justify-end px-4">
        <Button size="xs" variant="ghost" onPress={onPress}>
          {label}
        </Button>
      </View>
    );
  }

  return (
    <View className="flex-row items-center gap-2 px-4">
      <Typography.Description fit="remaining" numberOfLines={1}>
        {progress}
      </Typography.Description>
      <ContentStack size="fixed">
        <Button size="xs" variant="ghost" onPress={onPress}>
          <Button.Label numberOfLines={1}>{label}</Button.Label>
        </Button>
      </ContentStack>
    </View>
  );
}

export const ComposerNotice = Object.assign(Notice, { Retry, Delivery, Transfer });
