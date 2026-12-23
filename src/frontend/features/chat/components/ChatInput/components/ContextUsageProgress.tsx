import { CapacityMeter } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import {
  type ContextUsage,
  formatContextCapacity,
  formatContextUsagePercent,
} from '../utils/contextUsage';

export function ContextUsageProgress({ usage }: { usage: ContextUsage }) {
  const { t, locale } = useI18n();
  const language = locale;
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
