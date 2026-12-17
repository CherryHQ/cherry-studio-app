import { TranscriptMarker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { ScheduledRunReportData } from '@/shared/data/types/uiParts';

export function ScheduledRunReportPart({ data }: { data: ScheduledRunReportData }) {
  const { t } = useTranslation();
  const baseLabel = data.taskName
    ? t('chat.scheduledTaskMarker.named', { task: data.taskName })
    : t('chat.scheduledTaskMarker.unnamed');
  const label = data.failed
    ? t('chat.scheduledTaskMarker.failed', { label: baseLabel })
    : baseLabel;

  return <TranscriptMarker busy={false} inline={false} label={label} showLabel />;
}
