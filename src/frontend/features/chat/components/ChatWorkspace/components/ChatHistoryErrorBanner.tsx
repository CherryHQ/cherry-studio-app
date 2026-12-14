import { BackgroundPressExclusion, Button, Typography } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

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
        <Typography.Description fit="remaining" numberOfLines={2}>
          {title}
        </Typography.Description>
        {onRetry ? (
          <Button loading={isRetrying} size="xs" variant="ghost" onPress={onRetry}>
            {t('agent.actions.retry')}
          </Button>
        ) : null}
      </View>
    </BackgroundPressExclusion>
  );
}
