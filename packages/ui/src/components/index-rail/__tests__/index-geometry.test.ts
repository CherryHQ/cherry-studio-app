import { indexAtPosition } from '../index-geometry';

describe('rail geometry', () => {
  test('maps inset rail positions to navigation entries and clamps overflow', () => {
    expect(indexAtPosition(8, 116, 5, 8)).toBe(0);
    expect(indexAtPosition(47, 116, 5, 8)).toBe(1);
    expect(indexAtPosition(48, 116, 5, 8)).toBe(2);
    expect(indexAtPosition(108, 116, 5, 8)).toBe(4);
    expect(indexAtPosition(0, 116, 5, 8)).toBe(0);
    expect(indexAtPosition(116, 116, 5, 8)).toBe(4);
  });

  test('returns no target for empty or unmeasured rails', () => {
    expect(indexAtPosition(20, 0, 5, 8)).toBe(-1);
    expect(indexAtPosition(20, 100, 0, 8)).toBe(-1);
  });
});
