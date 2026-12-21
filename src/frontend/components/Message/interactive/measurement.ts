import type { Measurement } from '@/shared/data/types/generativeUI';

type Units = Omit<Extract<Measurement, object>, 'amount'>;

// Construct a formatter once per series. Neither the currency nor the period
// comes from the device region.
export function measurementFormatter(locale: string, units: Units = {}, missing = '—') {
  const { unit, precision, period, currency } = units;
  const digits =
    precision === undefined
      ? currency
        ? {}
        : { maximumSignificantDigits: 15 }
      : { minimumFractionDigits: precision, maximumFractionDigits: precision };
  const formatter = new Intl.NumberFormat(locale, {
    ...digits,
    ...(currency ? ({ style: 'currency', currency } as const) : {}),
  });
  return (amount: number | null) => {
    if (amount === null || !Number.isFinite(amount)) return missing;
    const parts = [formatter.format(amount), unit, period && '/ ' + period].filter(Boolean);
    return parts.join(' ').replaceAll(' ', '\u00a0');
  };
}

// Legacy values are already display text.
export function formatMeasurement(value: Measurement, locale: string) {
  return typeof value === 'object'
    ? measurementFormatter(locale, value)(value.amount)
    : String(value);
}
