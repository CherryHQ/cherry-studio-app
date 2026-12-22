import { BackgroundPressExclusion, RecoveryNotice } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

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
      <RecoveryNotice
        variant="banner"
        testID="chat-history-error-banner"
        message={title}
        retry={
          onRetry
            ? { onPress: onRetry, loading: isRetrying, label: t('agent.actions.retry') }
            : undefined
        }
      />
    </BackgroundPressExclusion>
  );
}
