import { BackgroundPressExclusion, Button, Spinner } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

type ChatOlderMessagesIndicatorProps = {
  errorTitle?: string;
  isLoading: boolean;
  onRetry?: () => void;
  topInset?: number;
};

export function ChatOlderMessagesIndicator({
  errorTitle,
  isLoading,
  onRetry,
  topInset = 0,
}: ChatOlderMessagesIndicatorProps) {
  const { t } = useTranslation();

  if (errorTitle && !isLoading) {
    return (
      <View
        className="absolute right-0 left-0 z-10 px-4 py-1.5"
        pointerEvents="box-none"
        style={{ top: topInset }}
      >
        <BackgroundPressExclusion>
          <View
            accessibilityRole="alert"
            className="flex-row items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-1.5"
            testID="chat-history-error-banner"
          >
            <Text className="min-w-0 flex-1 text-sm text-muted-foreground" numberOfLines={2}>
              {errorTitle}
            </Text>
            {onRetry ? (
              <Button size="xs" variant="ghost" onPress={onRetry}>
                {t('agent.actions.retry')}
              </Button>
            ) : null}
          </View>
        </BackgroundPressExclusion>
      </View>
    );
  }

  if (!isLoading) {
    return null;
  }

  return (
    <View className="flex-row items-center justify-center gap-2 border-b border-border bg-secondary px-3 py-1.5">
      <Spinner
        accessibilityLabel={t('chat.history.loading')}
        accessibilityRole="progressbar"
        size="sm"
      />
    </View>
  );
}
