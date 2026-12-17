import { buildActivityHeatmap, computeIntensityLevel } from '../heatmap';

describe('computeIntensityLevel', () => {
  it('maps zero and non-positive values to level 0', () => {
    expect(computeIntensityLevel(0, 10)).toBe(0);
    expect(computeIntensityLevel(-3, 10)).toBe(0);
    expect(computeIntensityLevel(5, 0)).toBe(0);
  });

  it('preserves direct step separation for small maxima (<= 4)', () => {
    expect(computeIntensityLevel(1, 3)).toBe(1);
    expect(computeIntensityLevel(2, 3)).toBe(2);
    expect(computeIntensityLevel(3, 3)).toBe(3);
    expect(computeIntensityLevel(4, 4)).toBe(4);
  });

  it('buckets larger counts monotonically across levels 1..4', () => {
    expect(computeIntensityLevel(1, 20)).toBe(1);
    expect(computeIntensityLevel(5, 20)).toBe(1);
    expect(computeIntensityLevel(8, 20)).toBe(2);
    expect(computeIntensityLevel(14, 20)).toBe(3);
    expect(computeIntensityLevel(20, 20)).toBe(4);
  });
});

describe('buildActivityHeatmap', () => {
  const referenceDate = new Date(2026, 11, 17, 12, 0, 0); // 2026-12-17 (Thursday)

  it('produces an aligned 52+ week grid covering exactly 365 trailing days', () => {
    const model = buildActivityHeatmap({
      dailyRecords: [
        { date: '2026-12-17', requests: 12, tokens: 4200 },
        { date: '2026-12-16', requests: 6, tokens: 1800 },
        { date: '2026-12-15', requests: 3, tokens: 900 },
        { date: '2026-01-01', requests: 1, tokens: 200 },
      ],
      referenceDate,
      firstRecordAt: new Date(2026, 0, 1, 9, 0, 0).getTime(),
    });

    expect(model.totalDays).toBe(365);
    expect(model.startDate).toBe('2025-12-18');
    expect(model.endDate).toBe('2026-12-17');
    expect(model.weeks.length).toBeGreaterThanOrEqual(52);
    expect(model.weeks.every((week) => week.cells.length === 7)).toBe(true);

    const inRangeCells = model.weeks.flatMap((week) => week.cells).filter((cell) => cell.isInRange);
    expect(inRangeCells).toHaveLength(365);
    expect(inRangeCells.filter((cell) => cell.isToday)).toHaveLength(1);
    expect(inRangeCells.find((cell) => cell.isToday)?.date).toBe('2026-12-17');

    expect(model.activeDays).toBe(4);
    expect(model.totalCollaborations).toBe(22);
    expect(model.currentStreak).toBe(3);
    expect(model.longestStreak).toBe(3);
    expect(model.peakDay).toEqual({ date: '2026-12-17', count: 12 });
    expect(model.daysTogether).toBe(351);
  });

  it('keeps an active streak alive when yesterday was active and today has no calls yet', () => {
    const model = buildActivityHeatmap({
      dailyRecords: [
        { date: '2026-12-16', requests: 4 },
        { date: '2026-12-15', requests: 2 },
        { date: '2026-12-14', requests: 5 },
      ],
      referenceDate,
    });

    expect(model.currentStreak).toBe(3);
    expect(model.longestStreak).toBe(3);
    expect(model.daysTogether).toBe(4);
  });

  it('resets currentStreak to 0 when neither today nor yesterday was active', () => {
    const model = buildActivityHeatmap({
      dailyRecords: [
        { date: '2026-12-10', requests: 5 },
        { date: '2026-12-11', requests: 7 },
        { date: '2026-12-12', requests: 9 },
        { date: '2026-12-13', requests: 3 },
      ],
      referenceDate,
    });

    expect(model.currentStreak).toBe(0);
    expect(model.longestStreak).toBe(4);
    expect(model.peakDay).toEqual({ date: '2026-12-12', count: 9 });
  });

  it('handles an empty usage history without negative or NaN values', () => {
    const model = buildActivityHeatmap({
      dailyRecords: [],
      referenceDate,
      firstRecordAt: null,
    });

    expect(model.activeDays).toBe(0);
    expect(model.totalCollaborations).toBe(0);
    expect(model.daysTogether).toBe(0);
    expect(model.currentStreak).toBe(0);
    expect(model.longestStreak).toBe(0);
    expect(model.peakDay).toBeNull();
  });

  it('merges duplicate date keys and ignores malformed dates', () => {
    const model = buildActivityHeatmap({
      dailyRecords: [
        { date: '2026-12-17', requests: 3, tokens: 100 },
        { date: '2026-12-17', requests: 4, tokens: 250 },
        { date: '2026-02-30', requests: 99 },
        { date: 'not-a-date', requests: 10 },
      ],
      referenceDate,
    });

    expect(model.totalCollaborations).toBe(7);
    expect(model.peakDay).toEqual({ date: '2026-12-17', count: 7 });
  });
});
