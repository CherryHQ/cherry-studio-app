import type { LocaleFormat } from '@/frontend/i18n';
import type { Measurement } from '@/shared/data/types/generativeUI';

type Units = Omit<Extract<Measurement, object>, 'amount'>;

// Construct a formatter once per series. Neither the currency nor the period
// comes from the device region.
export function measurementFormatter(format: LocaleFormat, units: Units = {}, missing = '—') {
  const { unit, precision, period, currency } = units;
  const digits =
    precision === undefined
      ? currency
        ? {}
        : { maximumSignificantDigits: 15 }
      : { minimumFractionDigits: precision, maximumFractionDigits: precision };
  const formatter = format.numberFormatter({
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
export function formatMeasurement(value: Measurement, format: LocaleFormat) {
  return typeof value === 'object'
    ? measurementFormatter(format, value)(value.amount)
    : String(value);
}
