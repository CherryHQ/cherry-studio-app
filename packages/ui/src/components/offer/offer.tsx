import CheckIcon from '@cherrystudio/app-icons/icons/check';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { SelectionIndicator } from '../selection-indicator';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { ActiveMark } from './usage';

type PageProps = {
  children: ReactNode;
  footer?: ReactNode;
  title: string;
  close: { label: string; onPress: () => void; testID?: string };
};
function Page({ children, footer, title, close }: PageProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-1 bg-card dark:bg-background"
      style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}
    >
      <View className="w-full max-w-2xl flex-row items-center gap-2 self-center px-4 py-2">
        <Button
          accessibilityLabel={close.label}
          icon={<XIcon />}
          onPress={close.onPress}
          shape="pill"
          size="lg"
          testID={close.testID}
          variant="tonal"
        />
        <Text
          accessibilityRole="header"
          className="min-w-0 flex-1 text-center text-[17px] font-semibold text-foreground"
          numberOfLines={1}
        >
          {title}
        </Text>
        <View className="w-12 shrink-0" />
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="w-full max-w-2xl self-center gap-6 px-5 pb-8 pt-4"
        contentInsetAdjustmentBehavior="never"
      >
        {children}
      </ScrollView>

      {footer ? (
        <View
          className="bg-card px-5 pt-2 dark:bg-background"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        >
          <View className="w-full max-w-2xl self-center">{footer}</View>
        </View>
      ) : (
        <View style={{ height: insets.bottom }} />
      )}
    </View>
  );
}

type OfferTitleProps = {
  title: string;
  badge?: string;
  activeLabel?: string;
  price?: string;
  subtitle?: string;
  description?: string;
};
function Title({ title, badge, activeLabel, price, subtitle, description }: OfferTitleProps) {
  return (
    <ContentStack gap="compact">
      <Inline gap="control" wrap>
        <Text
          accessibilityRole="header"
          className="text-[28px] font-bold tracking-tight text-foreground"
        >
          {title}
        </Text>
        {badge ? (
          <View className="max-w-full rounded-full bg-brand/10 px-2.5 py-0.5">
            <Typography.Caption emphasis="medium" tone="brand" numberOfLines={1}>
              {badge}
            </Typography.Caption>
          </View>
        ) : null}
      </Inline>
      {activeLabel ? (
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          <Inline gap="snug">
            <ActiveMark />
            <Text className="shrink text-sm leading-5 text-muted-foreground tabular-nums">
              {activeLabel}
            </Text>
          </Inline>
          {price ? (
            <Typography.Description emphasis="medium" format="numeric">
              {price}
            </Typography.Description>
          ) : null}
        </View>
      ) : subtitle ? (
        <Text className="text-sm leading-5 text-muted-foreground" numberOfLines={3}>
          {subtitle}
        </Text>
      ) : description ? (
        <Text className="text-xs leading-5 text-muted-foreground" numberOfLines={2}>
          {description}
        </Text>
      ) : null}
    </ContentStack>
  );
}
function Highlights({ items }: { items: readonly string[] }) {
  return (
    <ContentStack gap="group">
      {items.map((text) => (
        <Inline align="start" gap="control" key={text}>
          <View className="h-6.5 justify-center">
            <Glyph icon={CheckIcon} size="control" tone="brand" />
          </View>
          <Text className="flex-1 text-[17px] font-medium leading-[26px] text-foreground">
            {text}
          </Text>
        </Inline>
      ))}
    </ContentStack>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <Text className="text-[13px] leading-5 text-muted-foreground">{children}</Text>;
}

type ConsentProps = {
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  controlTestID?: string;
  children: ReactNode;
} & (
  | { control: 'checkbox'; accessibilityLabel: string }
  | { control: 'radio'; accessibilityLabel?: never }
);

/** Linked text can be an independent target or part of the selectable row. */
function Consent({
  checked,
  disabled,
  onPress,
  children,
  control,
  accessibilityLabel,
  controlTestID,
}: ConsentProps) {
  const separate = control === 'checkbox';
  const trigger = (
    <Pressable
      accessibilityRole={control}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      className={
        separate
          ? 'min-h-11 items-center justify-center px-1 active:opacity-60'
          : 'min-h-9 max-w-full flex-row items-center justify-center gap-2 self-center active:opacity-60'
      }
      disabled={disabled}
      hitSlop={separate ? 6 : 4}
      onPress={onPress}
      testID={controlTestID}
    >
      <SelectionIndicator control={control} disabled={disabled} selected={checked} />
      {separate ? null : <Typography.Caption fit="shrink">{children}</Typography.Caption>}
    </Pressable>
  );
  if (!separate) return trigger;
  return (
    <Inline gap="compact">
      {trigger}
      <Typography.Compact fit="fill">{children}</Typography.Compact>
    </Inline>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center justify-center gap-x-2">{children}</View>;
}
type TextActionProps = {
  children: string;
  role?: 'button' | 'link';
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
  controlTestID?: string;
  standalone?: boolean;
};
function TextAction({
  children,
  role = 'button',
  disabled,
  busy,
  onPress,
  controlTestID,
  standalone,
}: TextActionProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ busy, disabled }}
      className={
        standalone
          ? 'self-center py-1 active:opacity-60'
          : 'min-h-9 justify-center active:opacity-60'
      }
      disabled={disabled}
      hitSlop={standalone ? 6 : 4}
      onPress={onPress}
      testID={controlTestID}
    >
      <Typography.Caption>{children}</Typography.Caption>
    </Pressable>
  );
}

export const Offer = Object.assign(Page, { Title, Highlights, Note, Consent, Actions, TextAction });
