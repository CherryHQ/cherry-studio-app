import MessageCircleIcon from '@cherrystudio/app-icons/icons/message-circle';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { Text, View } from 'react-native';

type Match = string | readonly { text: string; highlighted: boolean }[];
function renderMatch(match: Match) {
  if (typeof match === 'string') return match;
  let offset = 0;
  return match.map((segment) => {
    const start = offset;
    offset += segment.text.length;
    return segment.highlighted ? (
      <Text className="font-semibold text-primary" key={start}>
        {segment.text}
      </Text>
    ) : (
      segment.text
    );
  });
}

export function DrawerResult({ title, description }: { title: Match; description: Match }) {
  return (
    <View className="flex-row items-center gap-4 py-3">
      <View className="size-11 items-center justify-center rounded-xl border-continuous border border-border">
        <MessageCircleIcon className="size-6 text-foreground" />
      </View>
      <ContentStack gap="detail" size="fill">
        <Text className="text-base text-foreground" numberOfLines={1}>
          {renderMatch(title)}
        </Text>
        {typeof description === 'string' ? (
          <Typography.Description numberOfLines={2}>{description}</Typography.Description>
        ) : (
          <Text className="text-muted-foreground text-sm" numberOfLines={2}>
            {renderMatch(description)}
          </Text>
        )}
      </ContentStack>
    </View>
  );
}
