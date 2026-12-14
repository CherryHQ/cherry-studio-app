import { effortSliderTrackHeight } from './effort-slider-visual';

export type EffortFrame = {
  height: number;
  left: number;
  top: number;
  width: number;
};

export type EffortOverlayLayout = {
  gaugeFrame: EffortFrame;
  labelFrame: EffortFrame;
  sliderFrame: EffortFrame;
};

export const effortTrackHeight = effortSliderTrackHeight;
export const effortTrackInset = 24;
export const effortLabelGap = 16;
export const effortLabelHeight = 24;
export const effortPanelHeight = effortLabelHeight + effortLabelGap + effortTrackHeight;

function isValidFrame(frame: EffortFrame): boolean {
  return (
    Number.isFinite(frame.height) &&
    Number.isFinite(frame.left) &&
    Number.isFinite(frame.top) &&
    Number.isFinite(frame.width) &&
    frame.height > 0 &&
    frame.width > 0
  );
}

/** Gauge-anchored morph geometry with a viewport-centered resting panel. */
export function getEffortOverlayLayout(
  composerFrame: EffortFrame,
  gaugeFrame: EffortFrame,
  viewportFrame: EffortFrame,
): EffortOverlayLayout | null {
  if (!isValidFrame(composerFrame) || !isValidFrame(gaugeFrame) || !isValidFrame(viewportFrame)) {
    return null;
  }

  const sliderWidth = Math.min(composerFrame.width, viewportFrame.width) - effortTrackInset * 2;
  if (sliderWidth < effortTrackHeight || viewportFrame.height < effortPanelHeight) {
    return null;
  }

  const panelTop = viewportFrame.top + (viewportFrame.height - effortPanelHeight) / 2;
  const sliderFrame = {
    height: effortTrackHeight,
    left: viewportFrame.left + (viewportFrame.width - sliderWidth) / 2,
    top: panelTop + effortLabelHeight + effortLabelGap,
    width: sliderWidth,
  };

  return {
    gaugeFrame,
    labelFrame: {
      height: effortLabelHeight,
      left: sliderFrame.left,
      top: panelTop,
      width: sliderWidth,
    },
    sliderFrame,
  };
}
