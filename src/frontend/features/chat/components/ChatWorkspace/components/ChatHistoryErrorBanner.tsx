import { BackgroundPressExclusion, Button } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

type ChatHistoryErrorBannerProps = {
  title: string;
  isRetrying?: boolean;
  onRetry?: () => void;
};

export function ChatHistoryErrorBanner({
  title,
  isRetrying = false,
  onRetry,
}: ChatHistoryErrorBannerProps) {
  const { t } = useTranslation();

  return (
    <BackgroundPressExclusion>
      <View
        accessibilityRole="alert"
        className="flex-row items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-1.5"
        testID="chat-history-error-banner"
      >
        <Text className="min-w-0 flex-1 text-sm text-muted-foreground" numberOfLines={2}>
          {title}
        </Text>
        {onRetry ? (
          <Button loading={isRetrying} size="xs" variant="ghost" onPress={onRetry}>
            {t('agent.actions.retry')}
          </Button>
        ) : null}
      </View>
    </BackgroundPressExclusion>
  );
}
