import { Typography } from '@ui/components/typography';
import { cn } from '@ui/utils/cn';
import type { ComponentType, ReactNode } from 'react';
import { Text, View } from 'react-native';

type BadgeIcon = ComponentType<{ className?: string }>;

const silent = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

export type BadgeProps = {
  /** Expose standalone badges to assistive tech; defaults to inert inside host rows. */
  accessible?: boolean;
  label: string;
  testID?: string;
  truncate?: boolean;
} & (
  | { tone?: 'neutral' | 'positive' | 'success' | 'info' | 'error'; icon?: never }
  | { tone: 'warning'; icon?: BadgeIcon }
);

export type BadgeIconProps = {
  icon: BadgeIcon;
  variant: 'muted' | 'plain' | 'filled';
  testID?: string;
};

export type BadgeStatusProps = {
  accessible?: boolean;
  label: string;
  testID?: string;
};

const statusStyles = {
  positive: { background: 'bg-tag-green', text: 'text-tag-green-foreground' },
  info: { background: 'bg-tag-blue', text: 'text-tag-blue-foreground' },
  error: { background: 'bg-tag-red', text: 'text-tag-red-foreground' },
} as const;

/** Read-only metadata badge; inline annotations share one continuous rounded-md geometry. */
function BadgeRoot({
  accessible = false,
  icon: Icon,
  label,
  testID,
  tone: status = 'neutral',
  truncate = false,
}: BadgeProps) {
  const a11yProps = accessible ? undefined : silent;
  const tone = status === 'success' ? 'positive' : status;
  const shrinkClassName = truncate ? 'shrink' : 'shrink-0';

  switch (tone) {
    case 'warning':
      return (
        <View
          {...a11yProps}
          className={cn(
            'max-w-full self-center flex-row items-center justify-center gap-1 rounded-md border-continuous bg-tag-amber px-2 py-0.5',
            shrinkClassName,
          )}
          testID={testID}
        >
          {Icon ? <Icon className="size-3 shrink-0 text-tag-amber-foreground" /> : null}
          <Text
            className="shrink font-medium text-xs text-tag-amber-foreground"
            numberOfLines={truncate ? 1 : undefined}
          >
            {label}
          </Text>
        </View>
      );
    case 'info':
    case 'error':
    case 'positive':
      return (
        <View
          {...a11yProps}
          className={cn(
            'max-w-full self-center justify-center rounded-md border-continuous',
            statusStyles[tone].background,
            'px-2 py-0.5',
            shrinkClassName,
          )}
          testID={testID}
        >
          <Text
            className={cn('font-medium text-xs', statusStyles[tone].text)}
            numberOfLines={truncate || tone === 'positive' ? 1 : undefined}
          >
            {label}
          </Text>
        </View>
      );
    case 'neutral':
      return (
        <View
          {...a11yProps}
          className={cn(
            'max-w-full self-center rounded-md border-continuous bg-secondary px-2 py-0.5',
            shrinkClassName,
          )}
          testID={testID}
        >
          <Text className="font-medium text-xs text-muted-foreground" numberOfLines={1}>
            {label}
          </Text>
        </View>
      );
  }
}

const iconFrames = {
  muted: 'min-w-5 shrink-0 flex-row items-center justify-center',
  plain: 'size-4 items-center justify-center',
  filled:
    'h-5 flex-row items-center justify-center rounded-md border-continuous bg-tag-blue px-1.5',
};

function IconBadge({ icon: Icon, testID, variant }: BadgeIconProps) {
  return (
    <View {...silent} className={iconFrames[variant]} testID={testID}>
      <Icon
        className={
          variant === 'muted' ? 'size-3.5 text-muted-foreground' : 'size-3 text-tag-blue-foreground'
        }
      />
    </View>
  );
}

/** A positive status carries its own readable label when used outside a row. */
function Status({ accessible = true, label, testID }: BadgeStatusProps) {
  const a11yProps = accessible ? undefined : silent;

  return (
    <View
      {...a11yProps}
      className="max-w-full flex-row items-center gap-1.5 rounded-full bg-success-subtle px-2.5 py-1"
      testID={testID}
    >
      <View className="size-1.5 shrink-0 rounded-full bg-success" />
      <Text className="shrink font-medium text-xs text-success-subtle-foreground">{label}</Text>
    </View>
  );
}

const inlineTones = {
  neutral: 'muted',
  info: 'tagBlue',
  positive: 'success',
  success: 'success',
  warning: 'warning',
  error: 'error',
} as const;

/** Unboxed status text for dense rows and values with their own hierarchy. */
function Inline({ label, tone = 'neutral' }: Pick<BadgeProps, 'label' | 'tone'>) {
  return (
    <Typography.Caption emphasis="medium" fit="compress" tone={inlineTones[tone]}>
      {label}
    </Typography.Caption>
  );
}

function Action({ children }: { children: string }) {
  return (
    <View className="rounded-full bg-foreground px-2.5 py-0.5">
      <Typography.Caption emphasis="strong" tone="inverse" numberOfLines={1}>
        {children}
      </Typography.Caption>
    </View>
  );
}

function Slot({ children }: { children?: ReactNode }) {
  return (
    <View className="w-5 items-center" importantForAccessibility="no-hide-descendants">
      {children}
    </View>
  );
}

export const Badge = Object.assign(BadgeRoot, { Slot, Icon: IconBadge, Status, Action, Inline });
