import {
  buildAiUsageRecordsRouteParams,
  parseAiUsageRecordsRouteParams,
} from '../aiUsageRecordsRouteParams';

describe('aiUsageRecordsRouteParams', () => {
  test('round-trips range, currency, scopeLabel, and null filter values', () => {
    const input = {
      costCurrency: 'USD' as const,
      filters: {
        modelId: null,
        providerId: 'openai',
        sourceType: null,
      },
      range: { from: 1_700_000_000_000, period: 'custom' as const, to: 1_700_086_399_999 },
      scopeLabel: 'Unknown model',
    };

    const encoded = buildAiUsageRecordsRouteParams(input);
    expect(parseAiUsageRecordsRouteParams(encoded)).toEqual(input);
  });

  test('falls back safely when params are missing or malformed', () => {
    const parsed = parseAiUsageRecordsRouteParams({
      costCurrency: 'INVALID',
      filters: '{bad-json',
      from: 'not-a-number',
      period: 'bad',
      to: '123',
    });

    expect(parsed.filters).toEqual({});
    expect(parsed.costCurrency).toBeUndefined();
    expect(parsed.scopeLabel).toBeUndefined();
    expect(parsed.range.period).toBe('30d');
    expect(parsed.range.to).toBeGreaterThanOrEqual(parsed.range.from);
  });

  test('drops invalid filter shapes while keeping valid range params', () => {
    const parsed = parseAiUsageRecordsRouteParams({
      filters: JSON.stringify({ unknownField: true }),
      from: '0',
      period: 'all',
      to: '1000',
    });

    expect(parsed.range).toEqual({ from: 0, period: 'all', to: 1000 });
    expect(parsed.filters).toEqual({});
  });

  test('falls back to 30d when timestamps exceed the valid ECMAScript Date range', () => {
    const parsed = parseAiUsageRecordsRouteParams({
      from: '0',
      period: 'custom',
      to: String(Number.MAX_SAFE_INTEGER),
    });

    expect(parsed.range.period).toBe('30d');
    expect(Number.isFinite(new Date(parsed.range.from).getTime())).toBe(true);
    expect(Number.isFinite(new Date(parsed.range.to).getTime())).toBe(true);
  });
});
