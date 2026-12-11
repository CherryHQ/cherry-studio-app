import { getAnchoredPanelLayout } from '../anchored-panel-layout';

const viewport = {
  height: 800,
  insets: { bottom: 24, left: 0, right: 0, top: 40 },
  panelHeight: 200,
  preferredMaxHeight: 400,
  preferredWidth: 320,
  width: 390,
};

describe('anchored panel placement', () => {
  it('opens below a trigger with room and keeps the panel inside the horizontal safe area', () => {
    const layout = getAnchoredPanelLayout({
      ...viewport,
      anchor: { height: 44, pageX: 300, pageY: 100, width: 60 },
    });

    expect(layout.opensAbove).toBe(false);
    expect(layout.top).toBe(152);
    expect(layout.left).toBeGreaterThanOrEqual(16);
    expect(layout.left + layout.width).toBeLessThanOrEqual(374);
  });

  it('opens above a trigger near the bottom instead of placing text offscreen', () => {
    const layout = getAnchoredPanelLayout({
      ...viewport,
      anchor: { height: 44, pageX: 20, pageY: 650, width: 112 },
    });

    expect(layout.opensAbove).toBe(true);
    expect(layout.top + layout.visibleHeight).toBe(642);
  });

  it('keeps a composer readout above its trigger even when the window includes keyboard space', () => {
    const layout = getAnchoredPanelLayout({
      ...viewport,
      anchor: { height: 32, pageX: 290, pageY: 450, width: 32 },
      panelHeight: 50,
      preferredPlacement: 'above',
      preferredWidth: 272,
    });
    expect(layout.opensAbove).toBe(true);
    expect(layout.top + layout.visibleHeight).toBe(442);
    expect(layout.left + layout.width).toBe(322);
  });

  it('bounds long content and wide panels in a small landscape viewport', () => {
    const layout = getAnchoredPanelLayout({
      ...viewport,
      anchor: { height: 44, pageX: 240, pageY: 120, width: 112 },
      height: 220,
      insets: { bottom: 20, left: 30, right: 30, top: 20 },
      panelHeight: 2000,
      width: 300,
    });

    expect(layout.width).toBe(208);
    expect(layout.visibleHeight).toBe(148);
    expect(layout.top).toBe(36);
    expect(layout.left).toBe(46);
    expect(layout.top + layout.visibleHeight).toBeLessThanOrEqual(184);
  });

  it('aligns the left edge with the trigger when preferredAlign is start', () => {
    const layout = getAnchoredPanelLayout({
      ...viewport,
      anchor: { height: 44, pageX: 16, pageY: 700, width: 44 },
      preferredAlign: 'start',
      preferredPlacement: 'above',
      preferredWidth: 244,
    });

    expect(layout.opensAbove).toBe(true);
    expect(layout.left).toBe(16);
    expect(layout.top + layout.visibleHeight).toBe(692);
  });
});
