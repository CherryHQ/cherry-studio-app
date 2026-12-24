import { formatForLocale } from '../format';

test.each(['en-US', 'fr-FR', 'de-DE', 'tr-TR'] as const)(
  'formats numbers and ratios for %s',
  (locale) => {
    const format = formatForLocale(locale);
    const options = { maximumFractionDigits: 1 };
    expect(format.number(12345.67, options)).toBe(
      new Intl.NumberFormat(locale, options).format(12345.67),
    );
    expect(format.percent(0.1234, options)).toBe(
      new Intl.NumberFormat(locale, { ...options, style: 'percent' }).format(0.1234),
    );
    expect(formatForLocale(locale)).toBe(format);
    expect(format.numberFormatter(options)).toBe(format.numberFormatter({ ...options }));
  },
);

test('distinguishes explicit task time zones and reuses identical date options', () => {
  const format = formatForLocale('en-US');
  const value = Date.UTC(2026, 0, 1, 17);
  const utc = { timeZone: 'UTC', day: 'numeric' } as const;
  const tokyo = { ...utc, timeZone: 'Asia/Tokyo' };
  expect(format.date(value, utc)).toBe('1');
  expect(format.date(new Date(value), tokyo)).toBe('2');
  expect(format.dateFormatter(utc)).toBe(format.dateFormatter({ ...utc }));
});
