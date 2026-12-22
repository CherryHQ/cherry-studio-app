import { TranscriptMarker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { CompactionAnchorData } from '@/shared/data/types/uiParts';

export function CompactionAnchorPart({ data }: { data: CompactionAnchorData }) {
  const { t } = useTranslation();

  const isCompacting = data.status === 'compacting';

  if (data.status === 'skipped') return null;

  const isInLoop = data.phase === 'in-loop';
  const saved =
    data.preTokens !== undefined &&
    data.postTokens !== undefined &&
    data.preTokens > data.postTokens
      ? data.preTokens - data.postTokens
      : undefined;
  const label = isCompacting
    ? t('chat.compaction.compacting')
    : saved === undefined
      ? t('chat.compaction.compacted_plain')
      : t('chat.compaction.compacted', { count: saved });
  const showLabel = isCompacting || isInLoop || saved !== undefined;

  return (
    <TranscriptMarker busy={isCompacting} inline={isInLoop} label={label} showLabel={showLabel} />
  );
}
