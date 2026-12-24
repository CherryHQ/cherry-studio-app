import { createInstance } from 'i18next';

import { formatForLocale } from '@/frontend/i18n/format';
import en from '@/frontend/i18n/locales/en-us.json';
import zh from '@/frontend/i18n/locales/zh-cn.json';
import type { CloudQuotaWindow } from '@/shared/contracts/cloud';

import {
  formatIntroOfferPrice,
  formatMediumDate,
  formatPlanModelAllowance,
  formatQuotaPercent,
  formatQuotaResetLabel,
  formatStoreBillingPeriod,
  formatSubscriptionPrice,
  getQuotaRemainingRatio,
} from '../cloudQuotaFormatting';

const i18n = createInstance();
const now = Date.parse('2026-12-02T12:00:00Z');
const window: CloudQuotaWindow = {
  window_type: 'rolling',
  duration_seconds: 3600,
  limit_units: 100,
  remaining_units: 25,
  used_units: 70,
  active_reserved_units: 5,
};

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    interpolation: { escapeValue: false },
    keySeparator: false,
    resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } },
  });
});

test.each([
  [100, 25, 0.25],
  [100, -5, 0],
  [100, 125, 1],
  [0, 25, 0],
  [-100, 25, 0],
])('clamps quota with limit %i and remaining %i to %f', (limit, remaining, expected) => {
  expect(
    getQuotaRemainingRatio({ ...window, limit_units: limit, remaining_units: remaining }),
  ).toBe(expected);
});

test('floors remaining quota percentage with locale-specific spacing', () => {
  expect(formatQuotaPercent(0.256, formatForLocale('en-US'))).toBe('25%');
  expect(formatQuotaPercent(0.256, formatForLocale('fr-FR'))).toBe('25\u00a0%');
  expect(formatQuotaPercent(0.9989, formatForLocale('en-US'))).toBe('99%');
  expect(formatQuotaPercent(0.29, formatForLocale('en-US'))).toBe('29%');
  expect(formatQuotaPercent(1, formatForLocale('en-US'))).toBe('100%');
  expect(formatQuotaPercent(0, formatForLocale('en-US'))).toBe('0%');
});

test('formats a medium date in the current timezone after the device timezone changes', () => {
  const DateTimeFormat = Intl.DateTimeFormat;
  let timeZone = 'UTC';
  const formatter = jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(
      (language, options) => new DateTimeFormat(language, { timeZone, ...options }),
    );
  const timestamp = Date.parse('2026-12-02T03:00:00Z');
  try {
    expect(formatMediumDate(timestamp, formatForLocale('en-US'))).toBe('Dec 2, 2026');
    timeZone = 'America/Los_Angeles';
    expect(formatMediumDate(timestamp, formatForLocale('en-US'))).toBe('Dec 1, 2026');
  } finally {
    formatter.mockRestore();
  }
});

const minute = 60_000;
const hour = 60 * minute;
const atOffset = (offset: number) => new Date(now + offset).toISOString();

test.each([
  [minute, 'Resets soon', 'Some quota returns soon'],
  [minute + 1, 'Resets in 2 mins', 'Some quota returns in 2 mins'],
  [hour - 1, 'Resets in 60 mins', 'Some quota returns in 60 mins'],
  [hour, 'Resets in 1 hr', 'Some quota returns in 1 hr'],
  [hour + 1, 'Resets in 2 hrs', 'Some quota returns in 2 hrs'],
  [48 * hour - 1, 'Resets in 48 hrs', 'Some quota returns in 48 hrs'],
])('formats reset and recovery %i ms away', (offset, reset, recovery) => {
  const timestamp = atOffset(offset);
  expect(
    formatQuotaResetLabel(
      { ...window, period_end: timestamp },
      formatForLocale('en-US'),
      i18n.t,
      now,
    ),
  ).toBe(reset);
  expect(
    formatQuotaResetLabel(
      { ...window, next_recovery_at: timestamp },
      formatForLocale('en-US'),
      i18n.t,
      now,
    ),
  ).toBe(recovery);
});

test.each([-minute, 0])(
  'omits recovery and reset labels for elapsed timestamps (%i ms)',
  (offset) => {
    const timestamp = atOffset(offset);
    for (const field of ['next_recovery_at', 'period_end']) {
      expect(
        formatQuotaResetLabel(
          { ...window, [field]: timestamp },
          formatForLocale('en-US'),
          i18n.t,
          now,
        ),
      ).toBeUndefined();
    }
  },
);

test('formats resets and recoveries at least 48 hours away as a localized calendar date', () => {
  const timestamp = atOffset(48 * hour);
  const date = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(
    new Date(timestamp),
  );
  expect(
    formatQuotaResetLabel(
      { ...window, period_end: timestamp },
      formatForLocale('zh-CN'),
      i18n.getFixedT('zh-CN'),
      now,
    ),
  ).toBe(`${date} 重置`);
  expect(
    formatQuotaResetLabel(
      { ...window, next_recovery_at: timestamp },
      formatForLocale('zh-CN'),
      i18n.getFixedT('zh-CN'),
      now,
    ),
  ).toBe(`${date}恢复部分额度`);
});

test.each<[CloudQuotaWindow['window_type'], string]>([
  ['rolling', 'Some quota returns in 3 mins'],
  ['calendar_day', 'Resets in 2 hrs'],
  ['subscription_month', 'Resets in 2 hrs'],
])('uses the preferred timestamp for %s windows', (windowType, expected) => {
  const quota = {
    ...window,
    window_type: windowType,
    next_recovery_at: atOffset(3 * minute),
    period_end: atOffset(2 * hour),
  };
  expect(formatQuotaResetLabel(quota, formatForLocale('en-US'), i18n.t, now)).toBe(expected);
});

test('falls back to the alternate timestamp only when the preferred one is missing', () => {
  const timestamp = atOffset(2 * hour);
  expect(
    formatQuotaResetLabel(
      { ...window, period_end: timestamp },
      formatForLocale('en-US'),
      i18n.t,
      now,
    ),
  ).toBe('Resets in 2 hrs');
  expect(
    formatQuotaResetLabel(
      { ...window, window_type: 'calendar_day', next_recovery_at: timestamp },
      formatForLocale('en-US'),
      i18n.t,
      now,
    ),
  ).toBe('Resets in 2 hrs');
  expect(
    formatQuotaResetLabel(
      { ...window, next_recovery_at: 'invalid', period_end: timestamp },
      formatForLocale('en-US'),
      i18n.t,
      now,
    ),
  ).toBeUndefined();
  expect(formatQuotaResetLabel(window, formatForLocale('en-US'), i18n.t, now)).toBeUndefined();
});

test.each(['month', 'MONTHLY'])('formats whole USD prices for %s billing', (interval) => {
  expect(
    formatSubscriptionPrice(
      { product_name: 'Plus', currency: 'usd', unit_amount: 1000, interval },
      formatForLocale('en-US'),
      i18n.t,
    ),
  ).toEqual({ formattedAmount: '$10', intervalLabel: 'Monthly', combinedLabel: '$10/mo' });
});

test.each(['week', 'WEEKLY'])('formats USD prices for %s billing', (interval) => {
  expect(
    formatSubscriptionPrice(
      { product_name: 'Plus', currency: 'USD', unit_amount: 299, interval },
      formatForLocale('en-US'),
      i18n.t,
    ),
  ).toEqual({ formattedAmount: '$2.99', intervalLabel: 'Weekly', combinedLabel: '$2.99/Wk.' });
});

test.each(['year', 'yearly', 'Annual'])(
  'formats fractional CNY prices for %s billing',
  (interval) => {
    expect(
      formatSubscriptionPrice(
        { product_name: 'Plus', currency: 'cny', unit_amount: 12850, interval },
        formatForLocale('zh-CN'),
        i18n.getFixedT('zh-CN'),
      ),
    ).toEqual({
      formattedAmount: '¥128.50',
      intervalLabel: '按年订阅',
      combinedLabel: '¥128.50/年',
    });
  },
);

test('preserves the supplied custom interval', () => {
  expect(
    formatSubscriptionPrice(
      { product_name: 'Plus', currency: 'USD', unit_amount: 1250, interval: 'Quarter' },
      formatForLocale('en-US'),
      i18n.t,
    ),
  ).toEqual({
    formattedAmount: '$12.50',
    intervalLabel: 'Quarter',
    combinedLabel: '$12.50/Quarter',
  });
});

test('falls back to the uppercase currency code when Intl rejects it', () => {
  expect(
    formatSubscriptionPrice(
      { product_name: 'Plus', currency: 'usd!', unit_amount: 1250, interval: 'month' },
      formatForLocale('en-US'),
      i18n.t,
    ),
  ).toEqual({
    formattedAmount: 'USD! 12.50',
    intervalLabel: 'Monthly',
    combinedLabel: 'USD! 12.50/mo',
  });
});

test('formats store ISO-8601 billing periods dynamically with fallback when absent', () => {
  expect(formatStoreBillingPeriod('P1M', '$9.99', i18n.t)).toEqual({
    intervalLabel: 'Monthly',
    combinedLabel: '$9.99/mo',
  });
  expect(formatStoreBillingPeriod(' p1y ', '¥368', i18n.getFixedT('zh-CN'))).toEqual({
    intervalLabel: '按年订阅',
    combinedLabel: '¥368/年',
  });
  expect(formatStoreBillingPeriod('P1W', '$2.99', i18n.t)).toEqual({
    intervalLabel: 'Weekly',
    combinedLabel: '$2.99/Wk.',
  });
  expect(formatStoreBillingPeriod(undefined, '8,49 €', i18n.t)).toEqual({
    intervalLabel: undefined,
    combinedLabel: '8,49 €',
  });
});

test('formats public money allowances from millionths and preserves sub-cent precision', () => {
  const allowance = {
    allocation_id: 'money',
    measurement_kind: 'money',
    currency: 'CNY',
    limit_units: 999_000_000,
  } as const;
  expect(
    formatPlanModelAllowance(
      { ...allowance, display_limit_units: 60_000_000 },
      formatForLocale('zh-CN'),
      i18n.t,
    ),
  ).toBe('¥60');
  expect(
    formatPlanModelAllowance(
      { ...allowance, currency: 'USD', display_limit_units: 123_456 },
      formatForLocale('en-US'),
      i18n.t,
    ),
  ).toBe('$0.123456');
  expect(formatPlanModelAllowance(allowance, formatForLocale('en-US'), i18n.t)).toBeUndefined();
});

test('uses the real request count for plural selection and formats it for the app language', () => {
  const allowance = {
    allocation_id: 'requests',
    measurement_kind: 'requests',
    limit_units: 1,
    display_limit_units: 700,
  } as const;
  expect(
    formatPlanModelAllowance(allowance, formatForLocale('en-US'), i18n.getFixedT('en-US')),
  ).toBe('1 request');
  expect(
    formatPlanModelAllowance(
      { ...allowance, limit_units: 1_500 },
      formatForLocale('de-DE'),
      i18n.getFixedT('en-US'),
    ),
  ).toBe('1.500 requests');
});

test('formats introductory offer prices, badges, and renewal footnotes in zh-CN and en-US', () => {
  expect(
    formatIntroOfferPrice(
      {
        currency: 'CNY',
        first_cycle_amount_fen: 990,
        recurring_amount_fen: 1990,
        discounted_cycles: 1,
        offer_version: 'v1',
      },
      formatForLocale('zh-CN'),
      i18n.getFixedT('zh-CN'),
    ),
  ).toEqual({
    firstCycleAmount: '¥9.90',
    recurringAmount: '¥19.90',
    badgeLabel: zh['cloud.sheet.limitedTimeOffer'],
    renewalFootnote: '之后 ¥19.90/月',
    primaryCtaLabel: '首月 ¥9.90 订阅',
  });

  expect(
    formatIntroOfferPrice(
      {
        currency: 'CNY',
        first_cycle_amount_fen: 5900,
        recurring_amount_fen: 9900,
        discounted_cycles: 2,
        offer_version: 'v2',
      },
      formatForLocale('en-US'),
      i18n.getFixedT('en-US'),
    ),
  ).toEqual({
    firstCycleAmount: 'CN¥59',
    recurringAmount: 'CN¥99',
    badgeLabel: en['cloud.sheet.limitedTimeOffer'],
    renewalFootnote: 'Then CN¥99/mo',
    primaryCtaLabel: 'Subscribe · CN¥59/mo',
  });
});
