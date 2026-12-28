import { BackgroundPressExclusion, RecoveryNotice } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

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
  const { t } = useI18n();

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
