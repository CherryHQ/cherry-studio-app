import { TranscriptMarker } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { ScheduledRunReportData } from '@/shared/data/types/uiParts';

import { scheduledRunReportLabel } from '../../body';

export function ScheduledRunReportPart({ data }: { data: ScheduledRunReportData }) {
  const { t } = useI18n();
  const label = scheduledRunReportLabel(data, t);

  return <TranscriptMarker busy={false} inline={false} label={label} showLabel />;
}
