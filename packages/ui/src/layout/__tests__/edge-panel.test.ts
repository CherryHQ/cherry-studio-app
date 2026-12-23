import { edgePanelInsets } from '../edge-panel';

describe('edgePanelInsets', () => {
  it('anchors trigger and panel to the edge and respects bottom insets >= 12', () => {
    expect(edgePanelInsets(60, 20)).toEqual({
      triggerRightInset: 2,
      panelRightInset: 16,
      top: 72,
      bottom: 36,
    });
  });

  it('clamps bottom inset baseline to 12 before adding clearance', () => {
    expect(edgePanelInsets(60, 4)).toEqual({
      triggerRightInset: 2,
      panelRightInset: 16,
      top: 72,
      bottom: 28,
    });
  });
});
