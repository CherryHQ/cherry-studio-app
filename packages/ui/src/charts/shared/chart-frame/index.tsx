import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Typography } from '../../../components/typography';
import { ContentStack, Inline } from '../../../layout/content-stack';

export type ChartFrameProps = {
  title: string;
  value?: string;
  subtitle?: string;
  legend?: ReactNode;
  children: ReactNode;
};

/** Consistent conclusion-first header layout shared by mobile pure-display charts. */
export function ChartFrame({ title, value, subtitle, legend, children }: ChartFrameProps) {
  return (
    <ContentStack gap="compact">
      <View className="gap-1">
        <Inline align="baseline" justify="between" gap="compact" wrap>
          <Typography.Body emphasis="strong" fit="shrink">
            {title}
          </Typography.Body>
          {subtitle ? <Typography.Caption format="numeric">{subtitle}</Typography.Caption> : null}
        </Inline>
        {value ? <Typography.SectionTitle format="numeric">{value}</Typography.SectionTitle> : null}
      </View>
      {legend}
      {children}
    </ContentStack>
  );
}
