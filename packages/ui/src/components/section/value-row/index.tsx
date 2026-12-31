import { Typography } from '@ui/components/typography';
import { Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { View } from 'react-native';

export type ValueRowProps = {
  label: string;
  value: string;
  variant: 'compact' | 'detail' | 'overview';
  selectable?: boolean;
};

function ValueRowRoot({ label, value, variant, selectable }: ValueRowProps) {
  switch (variant) {
    case 'detail':
      return (
        <View className="flex-row flex-wrap items-baseline gap-x-3 gap-y-1">
          <Typography.Caption className="max-w-full">{label}</Typography.Caption>
          <Typography.Caption
            align="right"
            className="ml-auto max-w-full"
            fit="compress"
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
  return (
    <View className="gap-2 rounded-xl border-continuous bg-secondary px-4 py-3">{children}</View>
  );
}

export const ValueRow = Object.assign(ValueRowRoot, { Summary });
