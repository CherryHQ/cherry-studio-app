import { Image, type ImageProps } from '@ui/components/image';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { use } from 'react';
import { Text, View, type ViewProps } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { ProgressBar } from '../progress-bar';

export type ProgressPageProps = Pick<ViewProps, 'onLayout'> & {
  percent: number | null;
  preparingLabel: string;
  title: string;
  description: string;
  logo: ImageProps['source'];
  resumeHint: string;
};

/** Available during startup, including the frame before native safe-area measurements arrive. */
export function ProgressPage({
  title,
  description,
  logo,
  resumeHint,
  percent,
  preparingLabel,
  onLayout,
}: ProgressPageProps) {
  const insets = use(SafeAreaInsetsContext);
  return (
    <View
      className="flex-1 bg-background px-8"
      onLayout={onLayout}
      style={{ paddingBottom: Math.max(insets?.bottom ?? 0, 16), paddingTop: insets?.top ?? 0 }}
    >
      <ContentStack align="center" justify="center" size="fill">
        <View className="w-full -translate-y-3.5 items-center">
          <View className="mb-6 size-18 overflow-hidden rounded-3xl border border-border">
            <Image
              accessibilityIgnoresInvertColors
              className="size-full"
              contentFit="cover"
              source={logo}
            />
          </View>
          <ContentStack align="center" gap="compact">
            <Typography.SubsectionTitle align="center">{title}</Typography.SubsectionTitle>
            <Text className="max-w-71 text-center text-sm text-muted-foreground">
              {description}
            </Text>
          </ContentStack>
          <ProgressBar
            layout="panel"
            percent={percent}
            preparingLabel={preparingLabel}
            label={title}
          />
        </View>
      </ContentStack>
      <View className="items-center pb-2">
        <Text className="max-w-72 text-center text-xs text-muted-foreground">{resumeHint}</Text>
      </View>
    </View>
  );
}
