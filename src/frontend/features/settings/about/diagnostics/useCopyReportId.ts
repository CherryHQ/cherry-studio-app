import { useTranslation } from 'react-i18next';

import { useClipboard } from '@/frontend/hooks/useClipboard';

export function useCopyReportId(reportId: string) {
  const { t } = useTranslation();
  const copyToClipboard = useClipboard();
  return async () => {
    await copyToClipboard(reportId, {
      success: t('settings.about.feedback.copySuccess'),
      failure: t('settings.about.feedback.copyFailed'),
    });
  };
}
