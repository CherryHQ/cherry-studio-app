import type { MenuAnchor } from '../menu/menu.types';

const EDGE = 14;
const ROW_HEIGHT = 44;
const PANEL_PADDING = 12;

/** Prefer a short message's edge. For an off-screen edge, stay near the pressed line. */
export function getMessageMenuLayout({
  anchor,
  message,
  width,
  height,
  insets,
  keyboardHeight,
  topInset = 0,
  bottomInset = 0,
  preferredWidth,
  rows,
  fixedHeight,
  fontScale,
}: {
  anchor: MenuAnchor;
  message?: MenuAnchor;
  width: number;
  height: number;
  insets: { top: number; bottom: number; left: number; right: number };
  keyboardHeight: number;
  topInset?: number;
  bottomInset?: number;
  preferredWidth: number;
  rows: number;
  fixedHeight: number;
  fontScale: number;
}) {
  const rowHeight = Math.max(ROW_HEIGHT, Math.ceil(22 * fontScale) + 16);
  const fixed = fixedHeight + PANEL_PADDING;
  const targetHeight = fixed + rows * rowHeight;
  const minimum = fixed + Math.min(3, rows) * rowHeight;
  // In landscape the keyboard can occupy most of the window. The overlay may
  // cover the editor when necessary, but must leave at least one reachable row.
  const safeBottom = height - insets.bottom - 8;
  const clearKeyboard = Math.min(safeBottom, height - keyboardHeight - 8);
  const bottomEdge = Math.min(
    safeBottom,
    Math.max(
      Math.min(clearKeyboard, height - bottomInset - 8),
      Math.min(clearKeyboard, insets.top + 8 + minimum),
      insets.top + 8 + fixed + rowHeight,
    ),
  );
  const topEdge = Math.max(insets.top + 8, Math.min(topInset + 8, bottomEdge - minimum));
  const available = bottomEdge - topEdge;
  const fitsBesideMessage =
    message &&
    (message.pageY - topEdge - EDGE >= targetHeight ||
      bottomEdge - message.pageY - message.height - EDGE >= targetHeight);
  const above = (fitsBesideMessage ? message.pageY - EDGE : anchor.pageY - 26) - topEdge;
  const below =
    bottomEdge - (fitsBesideMessage ? message.pageY + message.height + EDGE : anchor.pageY + 26);
  const opensAbove = below < targetHeight && above > below;
  const space = Math.max(above, below);
  // On a short screen allow overlap with the text before hiding all but one action.
  const limit = space < minimum ? available : space;
  const visibleRows = Math.max(1, Math.min(rows, Math.floor((limit - fixed) / rowHeight)));
  const maxHeight = Math.min(available, fixed + visibleRows * rowHeight);
  const top = opensAbove ? topEdge + above - maxHeight : bottomEdge - below;
  return {
    top: Math.max(topEdge, Math.min(top, bottomEdge - maxHeight)),
    right: insets.right + EDGE,
    width: Math.min(
      width - insets.left - insets.right - EDGE * 2,
      Math.ceil(preferredWidth * Math.max(1, fontScale)),
    ),
    maxHeight,
    opensAbove,
  };
}
