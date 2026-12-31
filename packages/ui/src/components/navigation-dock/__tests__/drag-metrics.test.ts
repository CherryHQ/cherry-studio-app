import { resolveDragMetrics, sameDragMetrics } from '../drag-metrics';

const dock = { x: 100, y: 780, width: 400, height: 46 };
const rail = { x: 397, y: 500, width: 52, height: 152 };

describe('resolveDragMetrics', () => {
  it.each([null, { ...dock, width: 0 }, { ...dock, height: 0 }])(
    'uses the end slot without a drop target for rect %j',
    (rect) => {
      expect(resolveDragMetrics(rect, 2, 'dock', 0, 0, 'horizontal', true)).toEqual({
        draggingOut: false,
        insertIndex: 2,
        overDock: false,
      });
    },
  );

  it.each([
    [84, 708, true],
    [516, 708, true],
    [83, 708, false],
    [517, 708, false],
    [300, 707, false],
  ])('checks compact dock hit slop at (%i, %i)', (x, y, overDock) => {
    expect(resolveDragMetrics(dock, 1, 'more', x, y, 'horizontal', false).overDock).toBe(overDock);
  });

  it('places compact dock slots symmetrically around its center', () => {
    const positions = [140, 250, 265, 335, 350, 460];
    const slots = (source: 'dock' | 'more') =>
      positions.map(
        (x) => resolveDragMetrics(dock, 2, source, x, 800, 'horizontal', true).insertIndex,
      );
    expect(slots('more')).toEqual([0, 0, 1, 1, 2, 2]);
    expect(slots('dock')).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('marks only a removable dock tab dragged above the compact dock threshold', () => {
    expect(resolveDragMetrics(dock, 2, 'dock', 300, 724, 'horizontal', true).draggingOut).toBe(
      false,
    );
    expect(resolveDragMetrics(dock, 2, 'dock', 300, 723, 'horizontal', true).draggingOut).toBe(
      true,
    );
    expect(resolveDragMetrics(dock, 2, 'dock', 300, 723, 'horizontal', false).draggingOut).toBe(
      false,
    );
    expect(resolveDragMetrics(dock, 2, 'more', 300, 723, 'horizontal', true).draggingOut).toBe(
      false,
    );
  });

  it.each([
    [341, 472, true],
    [341, 680, true],
    [340, 576, false],
    [420, 471, false],
    [420, 681, false],
  ])('checks vertical rail hit slop at (%i, %i)', (x, y, overDock) => {
    expect(resolveDragMetrics(rail, 1, 'more', x, y, 'vertical', false).overDock).toBe(overDock);
  });

  it.each([17, 69, 125, 126])('mirrors hit and unpin thresholds for a left rail at x=%i', (x) => {
    const leftRail = { ...rail, x: 17 };
    for (const source of ['more', 'dock'] as const) {
      expect(resolveDragMetrics(leftRail, 2, source, x, 576, 'vertical-left', true)).toEqual(
        resolveDragMetrics(rail, 2, source, 466 - x, 576, 'vertical', true),
      );
    }
  });

  it('uses vertical positions for rail insertion and reorder slots', () => {
    const positions = [525, 575, 577, 625];
    const slots = (source: 'dock' | 'more') =>
      positions.map(
        (y) => resolveDragMetrics(rail, 2, source, 420, y, 'vertical', true).insertIndex,
      );
    expect(slots('more')).toEqual([0, 1, 1, 2]);
    expect(slots('dock')).toEqual([0, 0, 1, 1]);
  });

  it('marks only a removable rail tab dragged left of the threshold', () => {
    expect(resolveDragMetrics(rail, 2, 'dock', 341, 576, 'vertical', true).draggingOut).toBe(false);
    expect(resolveDragMetrics(rail, 2, 'dock', 340, 576, 'vertical', true).draggingOut).toBe(true);
    expect(resolveDragMetrics(rail, 2, 'dock', 340, 576, 'vertical', false).draggingOut).toBe(
      false,
    );
    expect(resolveDragMetrics(rail, 2, 'more', 340, 576, 'vertical', true).draggingOut).toBe(false);
  });
});

it('compares all three drag metrics by value', () => {
  const metrics = { draggingOut: false, insertIndex: 0, overDock: true };
  expect(sameDragMetrics(metrics, { ...metrics })).toBe(true);
  expect(sameDragMetrics(metrics, { ...metrics, draggingOut: true })).toBe(false);
  expect(sameDragMetrics(metrics, { ...metrics, insertIndex: 1 })).toBe(false);
  expect(sameDragMetrics(metrics, { ...metrics, overDock: false })).toBe(false);
});
