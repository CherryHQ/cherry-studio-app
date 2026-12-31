import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CONTENT_WIDTH_CLASSES } from '../../../layout/content-width';
import { layoutSpacing } from '../../../layout/spacing';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { fadeEnter } from '../../../motion/presets';
import { Button } from '../../button';
import { Typography } from '../../typography';
import { AgentCreationHero } from '../agent-creation-hero';

export type AgentCreateSummaryRow = {
  id: string;
  label: string;
  value: string;
};

export type AgentCreateResultProps = {
  customizeLabel: string;
  description?: string | null;
  fallbackHint?: string;
  name: string;
  onCustomize: () => void;
  onStartChat: () => void;
  renderAvatar: (size: number) => ReactNode;
  rows: readonly AgentCreateSummaryRow[];
  startChatLabel: string;
};

/**
 * Post-creation celebration and configuration summary screen offering one-tap
 * chat entry or deeper manual customization.
 */
export function AgentCreateResult({
  customizeLabel,
  description,
  fallbackHint,
  name,
  onCustomize,
  onStartChat,
  renderAvatar,
  rows,
  startChatLabel,
}: AgentCreateResultProps) {
  const safeAreaInsets = useSafeAreaInsets();
  const reducedMotion = useLiveReducedMotion();

  return (
    <View className="flex-1" testID="agent-create-result-view">
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerClassName="grow justify-center px-4 py-6"
        showsVerticalScrollIndicator={false}
      >
        <Animated.View
          entering={reducedMotion ? undefined : fadeEnter}
          className={`mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-6`}
        >
          <View className="items-center gap-2">
            <AgentCreationHero haloActive={false} renderAvatar={renderAvatar} variant="result" />
            <View className="mt-1">
              <Typography.SectionTitle align="center">{name}</Typography.SectionTitle>
            </View>
            {description ? (
              <View className="px-4">
                <Typography.Compact align="center" tone="muted">
                  {description}
                </Typography.Compact>
              </View>
            ) : null}
            {fallbackHint ? (
              <View className="px-4">
                <Typography.Compact align="center" tone="muted">
                  {fallbackHint}
                </Typography.Compact>
              </View>
            ) : null}
          </View>

          <View className="rounded-2xl border border-border-subtle bg-card px-4 py-1">
            {rows.map((row, index) => (
              <View key={row.id}>
                <View className="flex-row items-center justify-between gap-4 py-2.5">
                  <Typography.Compact tone="muted">{row.label}</Typography.Compact>
                  <View className="min-w-0 flex-1">
                    <Typography.Compact align="right" numberOfLines={1}>
                      {row.value}
                    </Typography.Compact>
                  </View>
                </View>
                {index < rows.length - 1 ? <View className="h-px bg-border-subtle" /> : null}
              </View>
            ))}
          </View>
        </Animated.View>
      </ScrollView>

      <View
        className="border-t border-border-subtle bg-background px-4 pt-3"
        style={{ paddingBottom: Math.max(safeAreaInsets.bottom, layoutSpacing.pageGutter) }}
      >
        <View className={`mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-2.5`}>
          <Button
            icon={<SparklesIcon />}
            onPress={onStartChat}
            shape="pill"
            size="lg"
            testID="agent-create-start-chat-button"
          >
            {startChatLabel}
          </Button>
          <Button
            onPress={onCustomize}
            shape="pill"
            size="lg"
            testID="agent-create-customize-button"
            variant="secondary"
          >
            {customizeLabel}
          </Button>
        </View>
      </View>
    </View>
  );
}
