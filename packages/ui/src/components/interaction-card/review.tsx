import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import { type PropsWithChildren, type ReactNode, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { Typography } from '../typography';
import { Glyph, type GlyphProps } from '../typography/glyph';

export function Review({
  children,
  header,
  scrollable = false,
}: PropsWithChildren<{ header?: ReactNode; scrollable?: boolean }>) {
  return (
    <View className="min-h-0 shrink overflow-hidden rounded-2xl border-continuous border border-border bg-card">
      {header ? <View className="border-b border-border-subtle">{header}</View> : null}
      {scrollable ? (
        <ScrollView
          className="max-h-56 shrink"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </View>
  );
}

export function Path({
  accessibilityLabel,
  source,
  target,
  detail,
}: {
  accessibilityLabel: string;
  source: string;
  target?: string;
  detail?: string;
}) {
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessible
      className="flex-row items-center gap-2 px-3.5 py-2.5"
    >
      <Glyph icon={MonitorIcon} size="caption" tone="muted" fixed />
      <Inline gap="snug" size="remaining">
        <Typography.Compact emphasis="medium" fit="shrink" numberOfLines={1}>
          {source}
        </Typography.Compact>
        {target ? (
          <>
            <Typography.Compact fit="fixed" tone="subtle">
              ›
            </Typography.Compact>
            <Typography.Compact fit="shrink" numberOfLines={1}>
              {target}
            </Typography.Compact>
          </>
        ) : null}
        {detail ? (
          <>
            <Typography.Compact fit="fixed" tone="subtle">
              ·
            </Typography.Compact>
            <Typography.Description fit="compress" numberOfLines={1}>
              {detail}
            </Typography.Description>
          </>
        ) : null}
      </Inline>
    </View>
  );
}

export function Summary({
  title,
  count,
  children,
}: PropsWithChildren<{ title: string; count?: string }>) {
  return (
    <View className="gap-2.5 px-3.5 py-3">
      <Inline align="start" gap="item" justify="between">
        <Typography.Body emphasis="strong" fit="remaining" selectable>
          {title}
        </Typography.Body>
        {count ? (
          <Text className="shrink-0 pt-0.5 font-mono text-xs text-foreground-tertiary">
            {count}
          </Text>
        ) : null}
      </Inline>
      {children}
    </View>
  );
}

export function Attachment({ icon, label }: { icon: GlyphProps['icon']; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5 rounded-lg bg-secondary px-2.5 py-1">
      <Glyph icon={icon} size="caption" fixed tone="muted" />
      <Text className="max-w-48 text-xs text-foreground" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Details({
  children,
  showLabel,
  hideLabel,
}: PropsWithChildren<{ showLabel: string; hideLabel: string }>) {
  const [expanded, setExpanded] = useState(false);
  return (
    <ContentStack gap="compact">
      <View className="items-start px-1">
        <Button
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          size="inline"
          variant="ghost"
        >
          <Button.Label>{expanded ? hideLabel : showLabel}</Button.Label>
        </Button>
      </View>
      {expanded ? children : null}
    </ContentStack>
  );
}
