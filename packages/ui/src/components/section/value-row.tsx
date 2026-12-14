import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { Typography } from '../typography';

export type ValueRowProps = {
  label: string;
  value: string;
  variant: 'compact' | 'detail' | 'overview' | 'fact';
  selectable?: boolean;
};

function ValueRowRoot({ label, value, variant, selectable }: ValueRowProps) {
  switch (variant) {
    case 'fact':
      return (
        <View className="flex-row flex-wrap items-baseline gap-x-3 gap-y-1">
          <Text className="min-w-24 flex-1 text-xs text-muted-foreground">{label}</Text>
          <Text
            className="max-w-full shrink text-right text-xs text-foreground"
            selectable={selectable}
          >
            {value}
          </Text>
        </View>
      );
    case 'detail':
      return (
        <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <Typography.Caption>{label}</Typography.Caption>
          <Typography.Caption
            className="min-w-0"
            fit="shrink"
            format="numeric"
            selectable={selectable}
            tone="default"
          >
            {value}
          </Typography.Caption>
        </View>
      );
    case 'overview':
      return (
        <View className="flex-row justify-between gap-4 py-2">
          <Typography.Description className="flex-1">{label}</Typography.Description>
          <Typography.Compact
            align="right"
            className="max-w-[60%]"
            emphasis="medium"
            format="numeric"
            selectable={selectable}
          >
            {value}
          </Typography.Compact>
        </View>
      );
    case 'compact':
      return (
        <Inline gap="group" justify="between">
          <Typography.Description>{label}</Typography.Description>
          <Typography.Compact
            align="right"
            fit="shrink"
            format="numeric"
            numberOfLines={1}
            selectable={selectable}
          >
            {value}
          </Typography.Compact>
        </Inline>
      );
  }
}

function Summary({ children }: { children: ReactNode }) {
  return <View className="gap-2 rounded-xl bg-secondary px-4 py-3">{children}</View>;
}

export const ValueRow = Object.assign(ValueRowRoot, { Summary });
