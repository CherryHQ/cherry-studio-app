import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { Text, View } from 'react-native';

type TextChangeProps = {
  reason: string;
  before: string;
  after?: string | null;
  beforeLabel: string;
  afterLabel: string;
  removedLabel: string;
};

export function TextChange({
  reason,
  before,
  after,
  beforeLabel,
  afterLabel,
  removedLabel,
}: TextChangeProps) {
  return (
    <ContentStack gap="item">
      <Typography.Compact emphasis="medium" selectable>
        {reason}
      </Typography.Compact>
      <View className="overflow-hidden rounded-xl border border-border-subtle">
        <View className="gap-1.5 bg-secondary p-3">
          <Typography.Caption emphasis="medium" selectable>
            {beforeLabel}
          </Typography.Caption>
          <Typography.Compact selectable>{before}</Typography.Compact>
        </View>
        {after ? (
          <View className="gap-1.5 border-t border-border-subtle bg-success-subtle p-3">
            <Text className="font-medium text-xs text-success-subtle-foreground" selectable>
              {afterLabel}
            </Text>
            <Text className="text-sm text-success-subtle-foreground" selectable>
              {after}
            </Text>
          </View>
        ) : (
          <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2.5">
            <Typography.Caption emphasis="medium" selectable>
              {afterLabel}
            </Typography.Caption>
            <Typography.Compact emphasis="medium" selectable>
              {removedLabel}
            </Typography.Compact>
          </View>
        )}
      </View>
    </ContentStack>
  );
}
