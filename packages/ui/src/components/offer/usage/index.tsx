import { Image, type ImageProps } from '@ui/components/image';
import { ProgressTrack } from '@ui/components/progress/progress-track';
import { Typography } from '@ui/components/typography';
import { Inline, ContentStack } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

type MarkProps = {
  source: ImageProps['source'];
  size?: 'compact' | 'order' | 'account' | 'inline';
};

function Mark({ source, size = 'compact' }: MarkProps) {
  if (size === 'inline')
    return <Image accessibilityIgnoresInvertColors className="size-4.5 rounded" source={source} />;
  return (
    <View
      className={
        size === 'order'
          ? 'size-9 shrink-0 overflow-hidden rounded-lg border border-border bg-secondary'
          : size === 'account'
            ? 'size-10 shrink-0 overflow-hidden rounded-xl border border-border bg-secondary'
            : 'size-9 items-center justify-center overflow-hidden rounded-xl border border-border bg-secondary'
      }
    >
      <Image
        accessibilityIgnoresInvertColors
        className={size === 'compact' ? 'size-9' : 'size-full'}
        source={source}
      />
    </View>
  );
}

export function ActiveMark() {
  return <View className="size-2 shrink-0 rounded-full bg-success" />;
}

function Account({
  source,
  title,
  status,
  action,
}: {
  source: MarkProps['source'];
  title?: string;
  status: string;
  action: ReactNode;
}) {
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2.5 px-4 py-3">
      <Inline gap="control" size="remaining">
        <Mark size="account" source={source} />
        <ContentStack gap="detail" size="remaining">
          {title !== undefined ? (
            <Typography.Body emphasis="strong" numberOfLines={1}>
              {title}
            </Typography.Body>
          ) : null}
          <Inline gap="snug">
            <ActiveMark />
            <Typography.Caption fit="shrink" numberOfLines={1}>
              {status}
            </Typography.Caption>
          </Inline>
        </ContentStack>
      </Inline>
      {action}
    </View>
  );
}

function Summary({
  source,
  title,
  remaining,
}: {
  source: MarkProps['source'];
  title: string;
  remaining?: { label: string; percent: number };
}) {
  return (
    <View className="gap-2.5 px-4 py-3.5">
      <Inline gap="control" justify="between">
        <Inline gap="compact" size="compress">
          <Mark size="inline" source={source} />
          <Typography.Body emphasis="strong" fit="shrink">
            {title}
          </Typography.Body>
        </Inline>
        {remaining ? (
          <Typography.Caption fit="fixed" format="numeric">
            {remaining.label}
          </Typography.Caption>
        ) : null}
      </Inline>
      {remaining ? <ProgressTrack variant="usage" percent={remaining.percent} /> : null}
    </View>
  );
}

function Window({
  title,
  resetLabel,
  percent,
  remainingLabel,
}: {
  title: string;
  resetLabel?: string;
  percent: number;
  remainingLabel: string;
}) {
  return (
    <View className="gap-2.5 px-4 py-3.5">
      <Inline gap="item" justify="between">
        <Typography.Body emphasis="medium" fit="fill">
          {title}
        </Typography.Body>
        {resetLabel ? (
          <Text className="max-w-1/2 text-right text-xs text-muted-foreground tabular-nums">
            {resetLabel}
          </Text>
        ) : null}
      </Inline>
      <ProgressTrack variant="usage" percent={percent} />
      <Typography.Description format="numeric">{remainingLabel}</Typography.Description>
    </View>
  );
}

function Comparison({
  leading,
  title,
  value,
  emphasized,
  percent,
}: {
  leading?: ReactNode;
  title: string;
  value: string;
  emphasized?: boolean;
  percent?: number;
}) {
  return (
    <ContentStack gap="compact">
      <Inline gap="compact">
        {leading}
        <Typography.Body emphasis="medium" fit="fill">
          {title}
        </Typography.Body>
        <Text
          className={
            emphasized
              ? 'shrink text-right tabular-nums text-base font-semibold text-brand'
              : 'shrink text-right tabular-nums text-[15px] font-medium text-muted-foreground'
          }
        >
          {value}
        </Text>
      </Inline>
      {percent !== undefined ? <ProgressTrack variant="comparison" percent={percent} /> : null}
    </ContentStack>
  );
}

function WindowTitle({ children }: { children: string }) {
  return <Text className="text-[13px] font-medium text-muted-foreground">{children}</Text>;
}

export const Usage = { Mark, Account, Summary, Window, Comparison, WindowTitle } as const;
