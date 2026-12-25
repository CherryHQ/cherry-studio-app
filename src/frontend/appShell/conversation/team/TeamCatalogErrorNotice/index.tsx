import { RecoveryNotice } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

export function TeamCatalogErrorNotice({ onRetry }: { onRetry(): void }) {
  const { t } = useI18n();
  return (
    <RecoveryNotice
      variant="inline"
      message={t('teamAgent.unavailable')}
      retry={{ label: t('common.retry'), onPress: onRetry }}
    />
  );
}
