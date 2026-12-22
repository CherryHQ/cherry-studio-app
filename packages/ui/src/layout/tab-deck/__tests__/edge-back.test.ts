import {
  IOS_EDGE_BACK_PEEK_MAX_OFFSET,
  resolveEdgeBackVisualOffset,
  shouldCommitEdgeBack,
} from '../edge-back';

describe('edge-back physics helpers', () => {
  it('commits on sufficient distance or swipe velocity', () => {
    expect(shouldCommitEdgeBack(130, 0, 390, true)).toBe(true);
    expect(shouldCommitEdgeBack(100, 0, 390, true)).toBe(false);
    expect(shouldCommitEdgeBack(30, 550, 390, true)).toBe(true);
    expect(shouldCommitEdgeBack(10, 650, 390, true)).toBe(false);

    expect(shouldCommitEdgeBack(98, 0, 390, false)).toBe(true);
    expect(shouldCommitEdgeBack(60, 0, 390, false)).toBe(false);
    expect(shouldCommitEdgeBack(30, 520, 390, false)).toBe(true);
  });

  it('clamps 1:1 translation for underlay reveals and applies bounded rubber-band peek otherwise', () => {
    expect(resolveEdgeBackVisualOffset(-20, 390, true)).toBe(0);
    expect(resolveEdgeBackVisualOffset(150, 390, true)).toBe(150);
    expect(resolveEdgeBackVisualOffset(450, 390, true)).toBe(390);

    expect(resolveEdgeBackVisualOffset(-20, 390, false)).toBe(0);
    const peekMid = resolveEdgeBackVisualOffset(80, 390, false);
    const peekLarge = resolveEdgeBackVisualOffset(400, 390, false);
    expect(peekMid).toBeGreaterThan(0);
    expect(peekLarge).toBeGreaterThan(peekMid);
    expect(peekLarge).toBeLessThan(IOS_EDGE_BACK_PEEK_MAX_OFFSET);
  });
});
