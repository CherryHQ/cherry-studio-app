import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';
import { Surface } from '../surface';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { VisualAttentionFrame } from '../visual-attention-frame';

type Step = {
  label?: string;
  accessibilityLabel?: string;
  previous: { label: string; disabled?: boolean; onPress: () => void };
  next: { label: string; disabled?: boolean; onPress: () => void };
};

export function CardHeader({
  title,
  meta,
  step,
  collapse,
}: {
  title: string;
  meta?: string;
  step?: Step;
  collapse?: { label: string; onPress: () => void };
}) {
  return (
    <Inline align="start" gap="control" justify="between" size="fixed">
      <View className="min-h-7 min-w-0 flex-1 justify-center">
        <Typography.Body emphasis="medium" numberOfLines={3}>
          {title}
        </Typography.Body>
      </View>
      {step || meta || collapse ? (
        <Inline gap="detail" size="fixed">
          {meta && !step ? (
            <Text className="pr-1 text-muted-foreground text-xs tabular-nums" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
          {step ? (
            <>
              <TactilePressable
                accessibilityLabel={step.previous.label}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(step.previous.disabled) }}
                className="size-7 items-center justify-center rounded-full active:bg-secondary disabled:opacity-25"
                disabled={step.previous.disabled}
                hitSlop={6}
                onPress={step.previous.onPress}
                testID="interaction-dock-step-prev"
              >
                <ChevronLeftIcon className="size-4 text-foreground-tertiary" />
              </TactilePressable>
              {step.label ? (
                <Text
                  accessibilityLabel={step.accessibilityLabel}
                  className="px-0.5 text-muted-foreground text-xs tabular-nums"
                  numberOfLines={1}
                >
                  {step.label}
                </Text>
              ) : null}
              <TactilePressable
                accessibilityLabel={step.next.label}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(step.next.disabled) }}
                className="size-7 items-center justify-center rounded-full active:bg-secondary disabled:opacity-25"
                disabled={step.next.disabled}
                hitSlop={6}
                onPress={step.next.onPress}
                testID="interaction-dock-step-next"
              >
                <ChevronRightIcon className="size-4 text-foreground-tertiary" />
              </TactilePressable>
            </>
          ) : null}
          {collapse ? (
            <TactilePressable
              accessibilityLabel={collapse.label}
              accessibilityRole="button"
              className="size-7 items-center justify-center rounded-full active:bg-secondary"
              hitSlop={6}
              onPress={collapse.onPress}
              testID="interaction-dock-collapse"
            >
              <ChevronDownIcon className="size-4 text-foreground-tertiary" />
            </TactilePressable>
          ) : null}
        </Inline>
      ) : null}
    </Inline>
  );
}

export function CollapsedBar({
  onExpand,
  label,
  expandLabel,
}: {
  onExpand: () => void;
  label: string;
  expandLabel: string;
}) {
  return (
    <BackgroundPressExclusion>
      <View className="relative">
        <VisualAttentionFrame
          attentionVariant="collapsed"
          testID="interaction-dock-attention-frame"
          topCornerRadius={22}
        />
        <Surface className="border border-border bg-popover shadow-sm" shape="pill" tone="popover">
          <View
            className="flex-row items-center justify-between gap-2.5 py-1.5 pr-1.5 pl-3.5"
            testID="interaction-dock-collapsed"
          >
            <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
              {label}
            </Typography.Compact>
            <ContentStack size="fixed">
              <Button onPress={onExpand} shape="pill" size="sm" testID="interaction-dock-expand">
                <Button.Label numberOfLines={1}>{expandLabel}</Button.Label>
              </Button>
            </ContentStack>
          </View>
        </Surface>
      </View>
    </BackgroundPressExclusion>
  );
}

export function DetailValue({
  label,
  value,
  divided,
}: {
  label: string;
  value: ReactNode;
  divided: boolean;
}) {
  return (
    <View
      className={`flex-row items-start justify-between gap-3 py-2 ${divided ? 'border-t border-border-subtle' : ''}`}
    >
      <Text className="max-w-[45%] shrink text-muted-foreground text-xs" numberOfLines={2}>
        {label}
      </Text>
      <Typography.Caption align="right" fit="remaining" format="code" tone="default" selectable>
        {value}
      </Typography.Caption>
    </View>
  );
}
