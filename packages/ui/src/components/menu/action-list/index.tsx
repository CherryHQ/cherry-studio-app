import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import type { ReactNode, RefObject } from 'react';
import { Pressable, Text, View, type ViewInstance } from 'react-native';

import { ContentStack, Inline } from '../../../layout/content-stack';
import { Typography } from '../../typography';

function ActionListRoot({ children }: { children: ReactNode }) {
  return <View className="gap-5 px-6 pt-1 pb-3">{children}</View>;
}

function Tiles({ children }: { children: ReactNode }) {
  return (
    <Inline align="stretch" gap="item">
      {children}
    </Inline>
  );
}

function Tile({
  disabled = false,
  icon,
  label,
  onPress,
  ref,
}: {
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onPress: () => void;
  ref?: RefObject<ViewInstance | null>;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="min-h-20 min-w-0 flex-1 items-center justify-center gap-3 rounded-2xl border-continuous bg-secondary px-2 py-4 active:opacity-60 disabled:opacity-40"
      disabled={disabled}
      onPress={onPress}
      ref={ref}
    >
      {icon}
      <Typography.Compact align="center">{label}</Typography.Compact>
    </Pressable>
  );
}

/** With no action a row announces its value as static information. */
function Row({
  icon,
  label,
  onPress,
  ref,
  testID,
  value,
}: {
  icon: ReactNode;
  label: string;
  onPress?: () => void;
  ref?: RefObject<ViewInstance | null>;
  testID?: string;
  value?: string;
}) {
  const content = (
    <>
      <ContentStack size="fixed">{icon}</ContentStack>
      <Typography.Body fit="remaining" numberOfLines={1}>
        {label}
      </Typography.Body>
      {value ? (
        <Text
          className="min-w-0 max-w-40 shrink text-sm text-muted-foreground"
          ellipsizeMode="middle"
          numberOfLines={1}
        >
          {value}
        </Text>
      ) : null}
      {onPress && value ? (
        <ChevronRightIcon className="size-4 shrink-0 text-foreground-tertiary" />
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        accessible
        accessibilityLabel={value ? `${label}, ${value}` : label}
        className="min-h-14 flex-row items-center gap-3 rounded-xl border-continuous py-2"
        ref={ref}
        testID={testID}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-14 flex-row items-center gap-3 rounded-xl border-continuous py-2 active:opacity-60"
      onPress={onPress}
      ref={ref}
      testID={testID}
    >
      {content}
    </Pressable>
  );
}

export const ActionList = Object.assign(ActionListRoot, { Row, Tile, Tiles });
