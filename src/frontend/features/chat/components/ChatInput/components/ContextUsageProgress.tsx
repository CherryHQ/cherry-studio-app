import { CapacityMeter } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  type ContextUsage,
  formatContextCapacity,
  formatContextUsagePercent,
} from '../utils/contextUsage';

export function ContextUsageProgress({ usage }: { usage: ContextUsage }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const percent =
    usage.ratio === undefined
      ? '—'
      : formatContextUsagePercent(usage.ratio, language, usage.estimated);
  return (
    <CapacityMeter
      label={percent}
      ratio={usage.arcRatio}
      severity={usage.severity}
      unavailableLabel={t('chat.messageUsage.unavailable')}
      caption={t('chat.contextUsage.capacityShort', {
        value: formatContextCapacity(usage.capacity, language),
      })}
      trackTestID="chat-context-usage-progress"
    />
  );
}
