import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import {
  ActionMenu,
  Analytics,
  BottomSheet,
  Button,
  DateRangePicker,
  type DateRangeValue,
  Glyph,
  Typography,
} from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { customUsageRange, usageRange, type UsageRange } from '../utils/aiUsageAnalytics';
import { toLocalDateKey } from '../utils/aiUsageCalendar';

export const USAGE_PERIOD_LABELS = {
  today: 'aiUsage.today',
  '7d': 'aiUsage.period7Days',
  '30d': 'aiUsage.period30Days',
  all: 'aiUsage.periodAll',
  custom: 'aiUsage.periodCustom',
} as const;

export function AiUsageDateRangeSheet({
  range,
  onApply,
  onClose,
}: {
  range: UsageRange;
  onApply: (range: UsageRange) => void;
  onClose: () => void;
}) {
  const { i18n, t } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const [draft, setDraft] = useState<DateRangeValue>(() => ({
    startDate: new Date(range.from === 0 ? range.to : range.from),
    endDate: new Date(range.to),
  }));
  const nextRange =
    draft.startDate && draft.endDate
      ? customUsageRange(toLocalDateKey(draft.startDate), toLocalDateKey(draft.endDate))
      : null;
  const dateFormatter = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return (
    <BottomSheet
      open
      onClose={onClose}
      size="large"
      title={t('aiUsage.timeRange')}
      headerAction={
        <ActionMenu
          items={(['today', '7d', '30d', 'all'] as const).map((period) => ({
            id: period,
            label: t(USAGE_PERIOD_LABELS[period]),
            onPress: () => onApply(usageRange(period)),
          }))}
        >
          <Button size="sm" variant="ghost">
            <Button.Label>{t('aiUsage.quickRanges')}</Button.Label>
            <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
          </Button>
        </ActionMenu>
      }
      footer={
        <Button
          disabled={!nextRange}
          onPress={() => {
            if (nextRange) onApply(nextRange);
          }}
        >
          {t('common.done')}
        </Button>
      }
    >
      <Analytics.Calendar>
        <Typography.Body accessibilityLiveRegion="polite" emphasis="medium">
          {draft.startDate ? dateFormatter.format(draft.startDate) : t('aiUsage.fromDate')}
          {' – '}
          {draft.endDate ? dateFormatter.format(draft.endDate) : t('aiUsage.toDate')}
        </Typography.Body>
        <DateRangePicker
          locale={locale}
          minimumDate={new Date(0)}
          value={draft}
          onValueChange={setDraft}
          testID="ai-usage-date-range"
        />
      </Analytics.Calendar>
    </BottomSheet>
  );
}
