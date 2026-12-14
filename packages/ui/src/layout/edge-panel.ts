import { layoutWidths } from './content-width';

/** Keep the rail and draggable handle disjoint as the reading column or window changes. */
export function edgePanelInsets(
  containerWidth: number,
  contentTopInset: number,
  contentBottomInset: number,
) {
  const triggerRightInset =
    containerWidth >= 832
      ? Math.max(8, Math.floor((containerWidth - layoutWidths.reading) / 2) - 24)
      : 2;
  const panelRightInset =
    containerWidth >= 832
      ? Math.max(16, Math.floor((containerWidth - layoutWidths.reading) / 2))
      : 16;
  const top = contentTopInset + 12;
  const bottom = Math.max(contentBottomInset, 12) + 16;

  return { triggerRightInset, panelRightInset, top, bottom };
}
