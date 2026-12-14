export const drawerMetrics = {
  // Finger travel before the open/close swipe commits. Chat content holds native
  // horizontal scroll surfaces (markdown tables, code blocks, math) that claim a
  // touch once it passes the platform scroll threshold: Android touch slop (8dp)
  // or the UIScrollView start distance (about 10pt). The drawer must commit later
  // than both so those surfaces win and cancel it; the library default of 5
  // beats them and steals their scroll.
  swipeActivationDistance: 16,
  dockHeight: 44, // floating bottom dock's button height, shared by both buttons
  dockMinInset: 16, // minimum horizontal inset, expanded when the safe area requires it
  headerRowHeight: 40, // brand row's height below the status bar; the body scrolls under it
  headerGapY: 8, // header's breathing room above and below the brand row
  leadingSize: 28,
} as const;
// Native toolbar controls center this far above the bottom of an iOS header that keeps its own
// top margin, measured on an iPhone Duo's inner display.
const NATIVE_CONTROL_CENTER_FROM_HEADER_BOTTOM = 34;

/**
 * Top of the sidebar's title row, level with the chat header's controls. A header normally starts
 * below the top safe area. On an iPhone Duo's inner display it does not: upright, the header fills
 * the top inset itself; on its side the inset is zero and the header keeps its own top margin.
 */
export function resolveSidebarHeaderTop(top: number, chatHeaderHeight: number) {
  const isHeaderInTopInset = chatHeaderHeight > 0 && (top === 0 || chatHeaderHeight <= top);

  return isHeaderInTopInset
    ? chatHeaderHeight -
        NATIVE_CONTROL_CENTER_FROM_HEADER_BOTTOM -
        drawerMetrics.headerRowHeight / 2
    : top + drawerMetrics.headerGapY;
}
