import { useClipboard } from '@/frontend/hooks/useClipboard';
import { useI18n } from '@/frontend/i18n';

export function useCopyReportId(reportId: string) {
  const { t } = useI18n();
  const copyToClipboard = useClipboard();
  return async () => {
    await copyToClipboard(reportId, {
      success: t('settings.about.feedback.copySuccess'),
      failure: t('settings.about.feedback.copyFailed'),
    });
  };
}
