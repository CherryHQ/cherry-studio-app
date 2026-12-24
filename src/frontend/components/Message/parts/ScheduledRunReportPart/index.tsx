import { TranscriptMarker } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { ScheduledRunReportData } from '@/shared/data/types/uiParts';

export function ScheduledRunReportPart({ data }: { data: ScheduledRunReportData }) {
  const { t } = useI18n();
  const label = data.taskName
    ? t('chat.scheduledTaskMarker.named', { task: data.taskName })
    : t('chat.scheduledTaskMarker.unnamed');

  return <TranscriptMarker busy={false} inline={false} label={label} showLabel />;
}
