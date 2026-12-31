import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button } from '@ui/components/button';
import { DisclosureChevron, DisclosureContent } from '@ui/components/disclosure';
import { Surface } from '@ui/components/surface';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import type { PropsWithChildren } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

type QueueAction = { label: string; onPress: () => void; testID?: string };

function Queue({
  children,
  expanded,
  onToggle,
  testID,
  title,
  toggleTestID,
}: PropsWithChildren<{
  expanded: boolean;
  onToggle: () => void;
  testID?: string;
  title: string;
  toggleTestID?: string;
}>) {
  return (
    <Surface testID={testID}>
      <Button
        variant="ghost"
        size="sm"
        onPress={onToggle}
        accessibilityState={{ expanded }}
        icon={<DisclosureChevron expanded={expanded} className="size-4 text-foreground" />}
        testID={toggleTestID}
      >
        {title}
      </Button>
      <DisclosureContent animateOnMount={false}>
        {expanded ? (
          <View className="py-1 pl-4 pr-2">
            {/* Native scrolling cancels row taps; only detail text is selectable. */}
            <ScrollView
              className="max-h-40"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {children}
            </ScrollView>
          </View>
        ) : null}
      </DisclosureContent>
    </Surface>
  );
}

function Item({
  detail,
  disabled = false,
  loading,
  position,
  preview,
  submit,
  remove,
  title,
}: {
  detail?: string;
  disabled?: boolean;
  loading?: 'submit' | 'remove';
  position: number;
  preview: QueueAction;
  submit?: QueueAction;
  remove: QueueAction;
  title: string;
}) {
  const pending = disabled || loading !== undefined;
  const steering = loading === 'submit';
  const removing = loading === 'remove';
  return (
    <View className="min-h-10 flex-row items-center gap-2">
      {/* Sending order: the first row is the next to run. */}
      <Text className="min-w-3 self-start py-2.5 text-sm tabular-nums text-muted-foreground">
        {position}
      </Text>
      <TactilePressable
        accessibilityRole="button"
        accessibilityLabel={preview.label}
        className="min-w-0 flex-1 py-2.5"
        onPress={preview.onPress}
        testID={preview.testID}
      >
        <Typography.Compact numberOfLines={1}>{title}</Typography.Compact>
        {detail ? <Typography.Caption numberOfLines={1}>{detail}</Typography.Caption> : null}
      </TactilePressable>
      {submit ? (
        <Button
          accessibilityLabel={submit.label}
          disabled={pending}
          loading={steering}
          icon={<Glyph icon={ArrowUpIcon} size="inherit" tone="muted" />}
          onPress={submit.onPress}
          size="xs"
          variant="ghost"
          testID={submit.testID}
        >
          {submit.label}
        </Button>
      ) : null}
      <Button
        accessibilityLabel={remove.label}
        disabled={pending}
        icon={<Glyph icon={XIcon} size="inherit" tone="muted" />}
        loading={removing}
        onPress={remove.onPress}
        shape="pill"
        size="xs"
        variant="ghost"
        testID={remove.testID}
      />
    </View>
  );
}

function Preview({ children }: PropsWithChildren) {
  return (
    <ScrollView contentContainerClassName="gap-4 p-5" keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

function Attachment({
  accessibilityLabel,
  children,
  disabled,
  onPress,
  testID,
}: PropsWithChildren<{
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
}>) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {children}
      </View>
    </Pressable>
  );
}
export const InputQueue = Object.assign(Queue, { Item, Preview, Attachment });
