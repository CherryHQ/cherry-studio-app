import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Typography } from '../typography';

export type DataImportHeroProps = {
  artwork: ReactNode;
  subtitle?: string;
  testID?: string;
};

/** Compact brand artwork stage anchoring a URL-based data import screen. */
export function DataImportHero({ artwork, subtitle, testID }: DataImportHeroProps) {
  return (
    <View className="items-center gap-2.5 pt-1" testID={testID}>
      <View className="size-16 items-center justify-center overflow-hidden rounded-3xl border border-border-subtle border-continuous bg-card shadow-xs">
        {artwork}
      </View>
      {subtitle ? (
        <Typography.Compact align="center" tone="muted">
          {subtitle}
        </Typography.Compact>
      ) : null}
    </View>
  );
}
