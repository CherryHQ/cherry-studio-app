import type { LocaleFormat } from '@/frontend/i18n';
export function formatAiUsageCost(
  amount: number,
  currency: string,
  format: LocaleFormat,
  currencyDisplay: 'symbol' | 'code' | 'narrowSymbol' = 'symbol',
): string {
  const formatter = format.numberFormatter({
    style: 'currency',
    currency,
    currencyDisplay,
    maximumFractionDigits: 4,
  });
  return amount > 0 && amount < 0.0001 ? `<${formatter.format(0.0001)}` : formatter.format(amount);
}
