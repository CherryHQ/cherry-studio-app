import { composerActionSize, surfaceStyle } from './composer-layout';

const composerTextRowHeight = 44;
const composerToolbarRowHeight = 44;
const composerMinHeight = composerTextRowHeight + composerToolbarRowHeight;
const composerBottomLift = 4;

const composerMinBottomPadding = 8;
export const composerHorizontalScreenInset = 16;
export const composerContentGap = 24;
export const previewBottomInset = 12;

export function getComposerBottomPadding(bottomInset: number) {
  return Math.max(bottomInset, composerMinBottomPadding) + composerBottomLift;
}

/** Distance from the screen bottom to the toolbar action centers with the keyboard closed. */
export function getComposerActionCenterOffset(bottomInset: number) {
  return (
    getComposerBottomPadding(bottomInset) + surfaceStyle.paddingBottom + composerActionSize / 2
  );
}

export function getComposerMinimumHeight(bottomInset: number) {
  return composerMinHeight + getComposerBottomPadding(bottomInset);
}

export function getComposerKeyboardStickyOffset(bottomInset: number) {
  return Math.max(bottomInset - composerMinBottomPadding, 0);
}

/** Clearance beyond the padding already owned by the dock. */
export function getComposerExtraBottomOffset(bottomInset: number, dockClearance: number) {
  return dockClearance > 0
    ? Math.max(0, bottomInset + dockClearance - getComposerBottomPadding(bottomInset))
    : 0;
}
