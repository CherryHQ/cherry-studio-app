import type { Translate, LocaleFormat } from '@/frontend/i18n';
import type {
  CloudPlanIntroOffer,
  CloudPlanMonthlyAllowance,
  CloudPlans,
  CloudQuotaWindow,
} from '@/shared/contracts/cloud';

export function formatMediumDate(timestamp: number, format: LocaleFormat): string {
  return format.date(timestamp, { dateStyle: 'medium' });
}

export function formatQuotaWindow(window: CloudQuotaWindow, format: LocaleFormat, t: Translate) {
  if (window.window_type === 'subscription_month') return t('cloud.subscriptionMonth');
  if (window.window_type === 'calendar_day') return t('cloud.calendarDay');
  if (window.duration_seconds === 7 * 86400) return t('cloud.weeklyQuota');
  if (window.duration_seconds % 86400 === 0) {
    const days = window.duration_seconds / 86400;
    return t('cloud.rollingDays', {
      count: days,
      days: format.number(days),
    });
  }
  const hours = window.duration_seconds / 3600;
  return t('cloud.rollingHours', {
    count: hours,
    hours: format.number(hours),
  });
}

/** Short period labels leave room for the remaining percentage in compact app chrome. */
export function formatQuotaWindowShort(
  window: CloudQuotaWindow,
  format: LocaleFormat,
  t: Translate,
) {
  if (window.window_type === 'subscription_month') return t('cloud.quotaMonthShort');
  if (window.window_type === 'calendar_day') return t('cloud.quotaDayShort');
  if (window.duration_seconds === 7 * 86400) return t('cloud.quotaWeekShort');
  if (window.duration_seconds % 86400 === 0) {
    return t('cloud.quotaDaysShort', {
      days: format.number(window.duration_seconds / 86400),
    });
  }
  return t('cloud.quotaHoursShort', {
    hours: format.number(window.duration_seconds / 3600),
  });
}

export function getQuotaRemainingRatio(window: CloudQuotaWindow): number {
  return window.limit_units > 0
    ? Math.min(Math.max(window.remaining_units / window.limit_units, 0), 1)
    : 0;
}

export function formatQuotaPercent(ratio: number, format: LocaleFormat): string {
  const clamped = Math.min(Math.max(ratio, 0), 1);
  const floored = Math.floor(clamped * 100 + 1e-9) / 100;
  return format.percent(floored, { maximumFractionDigits: 0 });
}

export function formatPlanModelAllowance(
  allowance: CloudPlanMonthlyAllowance,
  format: LocaleFormat,
  t: Translate,
): string | undefined {
  if (allowance.measurement_kind === 'requests') {
    const count = allowance.limit_units;
    return t('cloud.sheet.requestCount', {
      count,
      formattedCount: format.number(count),
    });
  }

  const { currency, display_limit_units: units } = allowance;
  if (currency === undefined || units === undefined) return undefined;
  const amount = units / 1_000_000;
  const hasSubCent = units % 10_000 !== 0;
  return format.number(amount, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: hasSubCent ? 6 : 2,
  });
}

export function formatQuotaResetLabel(
  window: CloudQuotaWindow,
  format: LocaleFormat,
  t: Translate,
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
      minutes: format.number(minutes),
    });
  }
  if (diffMs < 48 * 3_600_000) {
    const hours = Math.max(1, Math.ceil(diffMs / 3_600_000));
    return t(isRecovery ? 'cloud.recoverInHours' : 'cloud.resetInHours', {
      count: hours,
      hours: format.number(hours),
    });
  }
  const date = format.date(targetMs, { month: 'short', day: 'numeric' });
  return t(isRecovery ? 'cloud.recoverOnDate' : 'cloud.resetOnDate', { date });
}

function formatCurrencyMinorUnits(
  unitAmount: number,
  currency: string,
  format: LocaleFormat,
): string {
  const upperCurrency = currency.toUpperCase();
  const amount = unitAmount / 100;
  const fractionDigits = unitAmount % 100 === 0 ? 0 : 2;
  try {
    return format.number(amount, {
      style: 'currency',
      currency: upperCurrency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
  } catch {
    return `${upperCurrency} ${amount.toFixed(fractionDigits)}`;
  }
}

export function formatIntroOfferPrice(
  offer: CloudPlanIntroOffer,
  format: LocaleFormat,
  t: Translate,
): {
  firstCycleAmount: string;
  recurringAmount: string;
  badgeLabel: string;
  renewalFootnote: string;
  primaryCtaLabel: string;
} {
  const firstCycleAmount = formatCurrencyMinorUnits(
    offer.first_cycle_amount_fen,
    offer.currency,
    format,
  );
  const recurringAmount = formatCurrencyMinorUnits(
    offer.recurring_amount_fen,
    offer.currency,
    format,
  );
  return {
    firstCycleAmount,
    recurringAmount,
    badgeLabel: t('cloud.sheet.limitedTimeOffer'),
    renewalFootnote: t('cloud.sheet.thenMonthlyPrice', { price: recurringAmount }),
    primaryCtaLabel:
      offer.discounted_cycles === 1
        ? t('cloud.sheet.subscribeFirstMonth', { price: firstCycleAmount })
        : t('cloud.sheet.subscribeWithPrice', {
            price: t('cloud.pricePerMonth', { price: firstCycleAmount }),
          }),
  };
}

export function formatSubscriptionPrice(
  price: NonNullable<CloudPlans['available_plans'][number]['subscription_price']>,
  format: LocaleFormat,
  t: Translate,
): { formattedAmount: string; intervalLabel: string; combinedLabel: string } {
  const formattedAmount = formatCurrencyMinorUnits(price.unit_amount, price.currency, format);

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
  t: Translate,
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
