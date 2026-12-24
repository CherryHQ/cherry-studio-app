import { TranscriptMarker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { ScheduledRunReportData } from '@/shared/data/types/uiParts';

import { scheduledRunReportLabel } from '../body';

export function ScheduledRunReportPart({ data }: { data: ScheduledRunReportData }) {
  const { t } = useTranslation();
  const label = scheduledRunReportLabel(data, t);

  return <TranscriptMarker busy={false} inline={false} label={label} showLabel />;
}
