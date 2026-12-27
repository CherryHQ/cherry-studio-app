import { TranscriptMarker } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { CompactionAnchorData } from '@/shared/data/types/uiParts';

import { compactionMarker } from '../../body';

export function CompactionAnchorPart({ data }: { data: CompactionAnchorData }) {
  const { t } = useI18n();

  if (data.status === 'skipped') return null;
  const { isCompacting, isInLoop, label, showLabel } = compactionMarker(data, t);
  return (
    <TranscriptMarker busy={isCompacting} inline={isInLoop} label={label} showLabel={showLabel} />
  );
}
