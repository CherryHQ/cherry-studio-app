import { classifyPeakRhythm, formatHourWindow, personaForHour } from '../rhythm';

describe('formatHourWindow', () => {
  it('formats standard and midnight-crossing 2-hour windows', () => {
    expect(formatHourWindow(9)).toBe('09:00–11:00');
    expect(formatHourWindow(22)).toBe('22:00–24:00');
    expect(formatHourWindow(23)).toBe('23:00–01:00');
  });
});

describe('personaForHour', () => {
  it('classifies every part of the 24-hour clock', () => {
    expect(personaForHour(6)).toBe('early_bird');
    expect(personaForHour(10)).toBe('morning_maker');
    expect(personaForHour(15)).toBe('afternoon_builder');
    expect(personaForHour(20)).toBe('evening_thinker');
    expect(personaForHour(23)).toBe('night_owl');
    expect(personaForHour(1)).toBe('night_owl');
  });
});

describe('classifyPeakRhythm', () => {
  it('returns balanced when there are no valid samples', () => {
    const result = classifyPeakRhythm(['invalid-date']);
    expect(result.persona).toBe('balanced');
    expect(result.peakHour).toBeNull();
    expect(result.peakWindowLabel).toBeNull();
    expect(result.sampleCount).toBe(0);
    expect(result.bucketCounts).toHaveLength(24);
  });

  it('identifies a night_owl peak using deterministic UTC offset', () => {
    const samples = [
      '2026-12-16T22:15:00Z',
      '2026-12-16T22:45:00Z',
      '2026-12-16T23:10:00Z',
      '2026-12-16T10:00:00Z',
    ];
    const result = classifyPeakRhythm(samples, { fixedUtcOffsetMinutes: 0 });
    expect(result.persona).toBe('night_owl');
    expect(result.peakHour).toBe(22);
    expect(result.peakWindowLabel).toBe('22:00–24:00');
    expect(result.sampleCount).toBe(4);
  });

  it('classifies an evenly spread day as balanced', () => {
    const samples = Array.from({ length: 12 }, (_, idx) => {
      const hour = String(idx * 2).padStart(2, '0');
      return `2026-12-16T${hour}:30:00Z`;
    });
    const result = classifyPeakRhythm(samples, { fixedUtcOffsetMinutes: 0 });
    expect(result.persona).toBe('balanced');
    expect(result.sampleCount).toBe(12);
  });
});
