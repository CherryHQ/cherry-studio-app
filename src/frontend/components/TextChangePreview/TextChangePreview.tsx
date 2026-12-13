import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { TFunction } from 'i18next';
import { Text, View } from 'react-native';

export function TextChangePreview({
  change,
  t,
}: {
  change: { before: string; after?: string | null; reason: string };
  t: TFunction;
}) {
  return (
    <ContentStack gap="item">
      <Typography.Compact emphasis="medium" selectable>
        {change.reason}
      </Typography.Compact>
      <View className="overflow-hidden rounded-xl border border-border-subtle">
        <View className="gap-1.5 bg-secondary p-3">
          <Typography.Caption emphasis="medium" selectable>
            {t('chat.question.before')}
          </Typography.Caption>
          <Typography.Compact selectable>{change.before}</Typography.Compact>
        </View>
        {change.after ? (
          <View className="gap-1.5 border-t border-border-subtle bg-success-subtle p-3">
            <Text className="font-medium text-xs text-success-subtle-foreground" selectable>
              {t('chat.question.after')}
            </Text>
            <Text className="text-sm text-success-subtle-foreground" selectable>
              {change.after}
            </Text>
          </View>
        ) : (
          <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2.5">
            <Typography.Caption emphasis="medium" selectable>
              {t('chat.question.after')}
            </Typography.Caption>
            <Typography.Compact emphasis="medium" selectable>
              {t('chat.question.removed')}
            </Typography.Compact>
          </View>
        )}
      </View>
    </ContentStack>
  );
}
