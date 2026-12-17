import { type PropsWithChildren, useState } from 'react';
import { Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { Typography } from '../typography';
import { Glyph, type GlyphProps } from '../typography/glyph';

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
      className="flex-row items-center gap-2 px-4 py-3"
    >
      <View className="size-1.5 shrink-0 rounded-full bg-primary" />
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
    <View className="gap-3 p-4">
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
