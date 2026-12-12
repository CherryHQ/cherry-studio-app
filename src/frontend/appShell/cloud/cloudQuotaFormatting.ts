import type { TFunction } from 'i18next';

import type {
  CloudPlanMonthlyAllowance,
  CloudPlans,
  CloudQuotaWindow,
} from '@/shared/contracts/cloud';

const MAX_FORMATTERS = 32;
const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatCloudNumber(
  value: number,
  language: string,
  options?: Intl.NumberFormatOptions,
): string {
  const key = options ? JSON.stringify([language, options]) : language;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(language, options);
    if (numberFormatters.size === MAX_FORMATTERS) numberFormatters.clear();
    numberFormatters.set(key, formatter);
  }
  return formatter.format(value);
}

export function formatCloudDate(
  timestamp: number,
  language: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  const key = JSON.stringify([language, timeZone, options]);
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, options);
    if (dateFormatters.size === MAX_FORMATTERS) dateFormatters.clear();
    dateFormatters.set(key, formatter);
  }
  return formatter.format(timestamp);
}

export function formatMediumDate(timestamp: number, language: string): string {
  return formatCloudDate(timestamp, language, { dateStyle: 'medium' });
}

export function formatQuotaWindow(window: CloudQuotaWindow, language: string, t: TFunction) {
  if (window.window_type === 'subscription_month') return t('cloud.subscriptionMonth');
  if (window.window_type === 'calendar_day') return t('cloud.calendarDay');
  if (window.duration_seconds === 7 * 86400) return t('cloud.weeklyQuota');
  if (window.duration_seconds % 86400 === 0) {
    const days = window.duration_seconds / 86400;
    return t('cloud.rollingDays', {
      count: days,
      days: formatCloudNumber(days, language),
    });
  }
  const hours = window.duration_seconds / 3600;
  return t('cloud.rollingHours', {
    count: hours,
    hours: formatCloudNumber(hours, language),
  });
}

/** Short period labels leave room for the remaining percentage in compact app chrome. */
export function formatQuotaWindowShort(window: CloudQuotaWindow, language: string, t: TFunction) {
  if (window.window_type === 'subscription_month') return t('cloud.quotaMonthShort');
  if (window.window_type === 'calendar_day') return t('cloud.quotaDayShort');
  if (window.duration_seconds === 7 * 86400) return t('cloud.quotaWeekShort');
  if (window.duration_seconds % 86400 === 0) {
    return t('cloud.quotaDaysShort', {
      days: formatCloudNumber(window.duration_seconds / 86400, language),
    });
  }
  return t('cloud.quotaHoursShort', {
    hours: formatCloudNumber(window.duration_seconds / 3600, language),
  });
}

export function getQuotaRemainingRatio(window: CloudQuotaWindow): number {
  return window.limit_units > 0
    ? Math.min(Math.max(window.remaining_units / window.limit_units, 0), 1)
    : 0;
}

export function formatQuotaPercent(ratio: number, language: string): string {
  return formatCloudNumber(ratio, language, { style: 'percent', maximumFractionDigits: 0 });
}

export function formatPlanModelAllowance(
  allowance: CloudPlanMonthlyAllowance,
  language: string,
  t: TFunction,
): string | undefined {
  if (allowance.measurement_kind === 'requests') {
    const count = allowance.limit_units;
    let formattedCount: string;
    try {
      formattedCount = formatCloudNumber(count, language);
    } catch {
      formattedCount = String(count);
    }
    return t('cloud.sheet.requestCount', { count, formattedCount });
  }

  const { currency, display_limit_units: units } = allowance;
  if (currency === undefined || units === undefined) return undefined;
  const amount = units / 1_000_000;
  const hasSubCent = units % 10_000 !== 0;
  try {
    return formatCloudNumber(amount, language, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 0,
      maximumFractionDigits: hasSubCent ? 6 : 2,
    });
  } catch {
    return `${currency} ${amount}`;
  }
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
      minutes: formatCloudNumber(minutes, language),
    });
  }
  if (diffMs < 48 * 3_600_000) {
    const hours = Math.max(1, Math.ceil(diffMs / 3_600_000));
    return t(isRecovery ? 'cloud.recoverInHours' : 'cloud.resetInHours', {
      count: hours,
      hours: formatCloudNumber(hours, language),
    });
  }
  const date = formatCloudDate(targetMs, language, { month: 'short', day: 'numeric' });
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
    formattedAmount = formatCloudNumber(amount, language, {
      style: 'currency',
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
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
