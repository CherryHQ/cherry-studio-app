import { RecoveryNotice } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

export function TeamCatalogErrorNotice({ onRetry }: { onRetry(): void }) {
  const { t } = useTranslation();
  return (
    <RecoveryNotice
      variant="inline"
      message={t('teamAgent.unavailable')}
      retry={{ label: t('common.retry'), onPress: onRetry }}
    />
  );
}
