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
    <View className="gap-3">
      <Text className="font-medium text-sm text-foreground" selectable>
        {change.reason}
      </Text>
      <View className="overflow-hidden rounded-xl border border-border-subtle">
        <View className="gap-1.5 bg-secondary p-3">
          <Text className="font-medium text-xs text-muted-foreground" selectable>
            {t('chat.question.before')}
          </Text>
          <Text className="text-sm text-foreground" selectable>
            {change.before}
          </Text>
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
            <Text className="font-medium text-xs text-muted-foreground" selectable>
              {t('chat.question.after')}
            </Text>
            <Text className="font-medium text-sm text-foreground" selectable>
              {t('chat.question.removed')}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}
