import type { TFunction } from 'i18next';

import type { CloudPlans, CloudQuotaWindow } from '@/shared/contracts/cloud';

export function formatQuotaWindow(window: CloudQuotaWindow, language: string, t: TFunction) {
  if (window.window_type === 'subscription_month') return t('cloud.subscriptionMonth');
  if (window.window_type === 'calendar_day') return t('cloud.calendarDay');
  if (window.duration_seconds === 7 * 86400) return t('cloud.weeklyQuota');
  if (window.duration_seconds % 86400 === 0) {
    const days = window.duration_seconds / 86400;
    return t('cloud.rollingDays', {
      count: days,
      days: new Intl.NumberFormat(language).format(days),
    });
  }
  const hours = window.duration_seconds / 3600;
  return t('cloud.rollingHours', {
    count: hours,
    hours: new Intl.NumberFormat(language).format(hours),
  });
}

/** Short period labels leave room for the remaining percentage in compact app chrome. */
export function formatQuotaWindowShort(window: CloudQuotaWindow, language: string, t: TFunction) {
  if (window.window_type === 'subscription_month') return t('cloud.quotaMonthShort');
  if (window.window_type === 'calendar_day') return t('cloud.quotaDayShort');
  if (window.duration_seconds === 7 * 86400) return t('cloud.quotaWeekShort');
  if (window.duration_seconds % 86400 === 0) {
    return t('cloud.quotaDaysShort', {
      days: new Intl.NumberFormat(language).format(window.duration_seconds / 86400),
    });
  }
  return t('cloud.quotaHoursShort', {
    hours: new Intl.NumberFormat(language).format(window.duration_seconds / 3600),
  });
}

export function getQuotaRemainingRatio(window: CloudQuotaWindow): number {
  return window.limit_units > 0
    ? Math.min(Math.max(window.remaining_units / window.limit_units, 0), 1)
    : 0;
}

export function formatQuotaPercent(ratio: number, language: string): string {
  return ratio.toLocaleString(language, { style: 'percent', maximumFractionDigits: 0 });
}

export function formatQuotaResetLabel(
  window: CloudQuotaWindow,
  language: string,
  t: TFunction,
  now = Date.now(),
): string | undefined {
  const timestamp =
    window.window_type === 'rolling'
      ? (window.next_recovery_at ?? window.period_end)
      : (window.period_end ?? window.next_recovery_at);
  if (timestamp === undefined) return undefined;

  const targetMs = Date.parse(timestamp);
  if (Number.isNaN(targetMs)) return undefined;

  const diffMs = targetMs - now;
  if (diffMs <= 0) return undefined;
  const isRecovery = window.window_type === 'rolling' && window.next_recovery_at !== undefined;
  if (diffMs <= 60_000) return t(isRecovery ? 'cloud.recoverSoon' : 'cloud.resetSoon');
  if (diffMs < 3_600_000) {
    const minutes = Math.max(1, Math.ceil(diffMs / 60_000));
    return t(isRecovery ? 'cloud.recoverInMinutes' : 'cloud.resetInMinutes', {
      count: minutes,
      minutes: new Intl.NumberFormat(language).format(minutes),
    });
  }
  if (diffMs < 48 * 3_600_000) {
    const hours = Math.max(1, Math.ceil(diffMs / 3_600_000));
    return t(isRecovery ? 'cloud.recoverInHours' : 'cloud.resetInHours', {
      count: hours,
      hours: new Intl.NumberFormat(language).format(hours),
    });
  }
  const date = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }).format(
    new Date(targetMs),
  );
  return t(isRecovery ? 'cloud.recoverOnDate' : 'cloud.resetOnDate', { date });
}

export function formatSubscriptionPrice(
  price: NonNullable<CloudPlans['available_plans'][number]['subscription_price']>,
  language: string,
  t: TFunction,
): { formattedAmount: string; intervalLabel: string; combinedLabel: string } {
  const currency = price.currency.toUpperCase();
  const amount = price.unit_amount / 100;
  const fractionDigits = price.unit_amount % 100 === 0 ? 0 : 2;
  let formattedAmount: string;
  try {
    formattedAmount = new Intl.NumberFormat(language, {
      style: 'currency',
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
  } catch {
    formattedAmount = `${currency} ${amount.toFixed(fractionDigits)}`;
  }

  switch (price.interval.toLowerCase()) {
    case 'week':
    case 'weekly':
      return {
        formattedAmount,
        intervalLabel: t('cloud.billingWeekly'),
        combinedLabel: t('cloud.pricePerPeriod', {
          price: formattedAmount,
          interval: t('cloud.quotaWeekShort'),
        }),
      };
    case 'month':
    case 'monthly':
      return {
        formattedAmount,
        intervalLabel: t('cloud.billingMonthly'),
        combinedLabel: t('cloud.pricePerMonth', { price: formattedAmount }),
      };
    case 'year':
    case 'yearly':
    case 'annual':
      return {
        formattedAmount,
        intervalLabel: t('cloud.billingYearly'),
        combinedLabel: t('cloud.pricePerYear', { price: formattedAmount }),
      };
    default:
      return {
        formattedAmount,
        intervalLabel: price.interval,
        combinedLabel: t('cloud.pricePerPeriod', {
          price: formattedAmount,
          interval: price.interval,
        }),
      };
  }
}

export function formatStoreBillingPeriod(
  billingPeriod: string | undefined,
  displayPrice: string,
  t: TFunction,
): { intervalLabel?: string; combinedLabel: string } {
  const normalized = billingPeriod?.trim().toUpperCase();
  switch (normalized) {
    case 'P1M':
      return {
        intervalLabel: t('cloud.billingMonthly'),
        combinedLabel: t('cloud.pricePerMonth', { price: displayPrice }),
      };
    case 'P1Y':
      return {
        intervalLabel: t('cloud.billingYearly'),
        combinedLabel: t('cloud.pricePerYear', { price: displayPrice }),
      };
    case 'P1W':
      return {
        intervalLabel: t('cloud.billingWeekly'),
        combinedLabel: t('cloud.pricePerPeriod', {
          price: displayPrice,
          interval: t('cloud.quotaWeekShort'),
        }),
      };
    default:
      return {
        intervalLabel: undefined,
        combinedLabel: displayPrice,
      };
  }
}
