import type { ComponentType, ReactNode } from 'react';
import { Text, View } from 'react-native';

import { cn } from '../../utils';
import { Typography } from '../typography';

type BadgeIcon = ComponentType<{ className?: string }>;

const silent = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

export type BadgeProps = {
  label: string;
  testID?: string;
} & ({ tone?: 'neutral' | 'positive'; icon?: never } | { tone: 'warning'; icon?: BadgeIcon });

export type BadgeIconProps = {
  icon: BadgeIcon;
  variant: 'muted' | 'plain' | 'filled';
  testID?: string;
};

export type BadgeStatusProps = {
  label: string;
  variant: 'dot' | 'outline';
};

/** Inert annotations are announced once by the containing row. */
function BadgeRoot({ icon: Icon, label, testID, tone = 'neutral' }: BadgeProps) {
  switch (tone) {
    case 'warning':
      return (
        <View
          {...silent}
          className="max-w-[45%] shrink-0 flex-row items-center justify-center gap-1 rounded-xl border-continuous bg-tag-amber px-2 py-0.5"
          testID={testID}
        >
          {Icon ? <Icon className="size-3 shrink-0 text-tag-amber-foreground" /> : null}
          <Text className="shrink font-medium text-xs text-tag-amber-foreground">{label}</Text>
        </View>
      );
    case 'positive':
      return (
        <View
          {...silent}
          className="justify-center rounded-sm border-continuous bg-tag-green px-1.25"
          testID={testID}
        >
          <Text className="font-medium text-xs text-tag-green-foreground" numberOfLines={1}>
            {label}
          </Text>
        </View>
      );
    case 'neutral':
      return (
        <View
          {...silent}
          className="shrink-0 self-center rounded-lg bg-secondary px-2 py-0.5"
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
    'h-5 flex-row items-center justify-center rounded-lg border-continuous bg-tag-blue px-1.5',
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
function Status({ label, variant }: BadgeStatusProps) {
  const dot = variant === 'dot';
  return (
    <View
      className={cn(
        'flex-row items-center bg-success-subtle',
        dot
          ? 'gap-1.5 rounded-full px-2.5 py-1'
          : 'shrink-0 justify-center rounded-lg border border-success-border px-1.5 py-0.5',
      )}
    >
      {dot ? <View className="size-1.5 rounded-full bg-success" /> : null}
      <Text
        className="font-medium text-xs text-success-subtle-foreground"
        numberOfLines={dot ? undefined : 1}
        style={dot ? undefined : { includeFontPadding: false, textAlignVertical: 'center' }}
      >
        {label}
      </Text>
    </View>
  );
}

function Action({ children }: { children: string }) {
  return (
    <View className="rounded-full bg-foreground px-2 py-0.5">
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

export const Badge = Object.assign(BadgeRoot, { Slot, Icon: IconBadge, Status, Action });
