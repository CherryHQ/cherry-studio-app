import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { usageRange } from '../../utils/aiUsageAnalytics';
import { useFootprintAnalytics } from '../useFootprintAnalytics';

const mockCosts = [
  { currency: 'CNY', total: 8 },
  { currency: 'USD', total: 100 },
];
jest.mock('@/frontend/data', () => ({
  useQuery: (path: string, { query }: { query: { currency?: string } }) => ({
    data:
      path === '/ai-usage-records/timeline'
        ? { buckets: [] }
        : {
            timeline: { costTotals: mockCosts },
            stats: { totals: { costCurrency: query.currency } },
          },
  }),
}));

describe('useFootprintAnalytics', () => {
  const yearWindow = { from: 0, to: new Date(2026, 11, 17).getTime() };
  const date = '2026-12-15';
  let analytics: ReturnType<typeof useFootprintAnalytics>;
  let renderer: ReactTestRenderer;

  function Probe({ requests = 8 }: { requests?: number }) {
    analytics = useFootprintAnalytics({
      yearWindow,
      unfilteredYearDailyRecords: [{ date, requests, recordCount: 1 }],
    });
    return null;
  }

  beforeEach(() => {
    act(() => {
      renderer = create(<Probe />);
    });
  });
  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('switches the cost summary, breakdown and record filter together', () => {
    expect(analytics.costs).toEqual(mockCosts);
    expect(analytics.activeCost).toEqual(mockCosts[0]);
    act(() => analytics.selectCurrency('USD'));
    expect(analytics.metric).toBe('cost');
    expect(analytics.activeCost).toEqual(mockCosts[1]);
    expect(analytics.analyticsData?.stats.totals.costCurrency).toBe('USD');
    expect(analytics.costCurrency).toBe('USD');
    act(() => analytics.selectCurrency('CNY'));
    expect(analytics.analyticsData?.stats.totals.costCurrency).toBe('CNY');
    expect(analytics.costCurrency).toBe('CNY');
    act(() => analytics.selectMetric('requests'));
    expect(analytics.costCurrency).toBeUndefined();
  });

  it('rereads the selected day after refresh and clears it on period changes', () => {
    expect(analytics.heatmapDailyRecords).toHaveLength(0);
    act(() => analytics.setChartMode('heatmap'));
    act(() => analytics.setSelectedDate(date));
    expect(analytics.selectedHeatmapCell).toEqual({ date, requests: 8, recordCount: 1 });
    act(() => renderer.update(<Probe requests={12} />));
    expect(analytics.selectedHeatmapCell?.requests).toBe(12);
    act(() => analytics.selectRange(usageRange('today')));
    expect(analytics.selectedHeatmapCell).toBeUndefined();
    act(() => analytics.setSelectedDate(date));
    act(() => analytics.shiftRange(-1));
    expect(analytics.selectedHeatmapCell).toBeUndefined();
  });
});
