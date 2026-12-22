/** Anchor the rail and floating panel to the conversation edge while clearing header and dock insets. */
export function edgePanelInsets(contentTopInset: number, contentBottomInset: number) {
  return {
    triggerRightInset: 2,
    panelRightInset: 16,
    top: contentTopInset + 12,
    bottom: Math.max(contentBottomInset, 12) + 16,
  };
}
