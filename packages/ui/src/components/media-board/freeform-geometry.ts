export type MediaPoint = { x: number; y: number };
export type MediaPort = 'input' | 'output';
export type BoardItem = MediaPoint & { id: string };
export type BoardSize = { width: number; height: number };
export type BoardDrag = {
  item: BoardItem;
  origin: MediaPoint;
  point: MediaPoint;
  port?: MediaPort;
};

export const PORT_OFFSET = 16;
export const CARD_WIDTH = 192;
export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 2.5;

export function cardCenter(item: BoardItem, drag: BoardDrag | null): MediaPoint {
  'worklet';
  if (!drag || drag.item.id !== item.id || drag.port) return item;
  return { x: item.x + drag.point.x - drag.origin.x, y: item.y + drag.point.y - drag.origin.y };
}

export function hitBoard(
  items: readonly BoardItem[],
  selected: string | null,
  point: MediaPoint,
  height: number,
  scale: number,
  exceptId?: string,
): { item: BoardItem; port?: MediaPort } | undefined {
  'worklet';
  // Paint order and hit order match. The selected card and its ports sit above peers.
  const active = items.find((item) => item.id === selected && item.id !== exceptId);
  const half = CARD_WIDTH / 2;
  if (active) {
    const dx = point.x - active.x;
    const dy = point.y - active.y;
    const radius = Math.min(half / 2, 22 / scale);
    if (Math.abs(Math.abs(dx) - half - PORT_OFFSET) <= radius && Math.abs(dy) <= radius)
      return { item: active, port: dx < 0 ? 'input' : 'output' };
    if (Math.abs(dx) <= half && Math.abs(dy) <= height / 2) return { item: active };
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (
      item.id !== exceptId &&
      Math.abs(point.x - item.x) <= half &&
      Math.abs(point.y - item.y) <= height / 2
    )
      return { item };
  }
  return undefined;
}

export function fitBoard(items: readonly BoardItem[], height: number, viewport: BoardSize) {
  if (!items.length) return { x: 0, y: 0, scale: 1 };
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const item of items) {
    left = Math.min(left, item.x - CARD_WIDTH / 2);
    right = Math.max(right, item.x + CARD_WIDTH / 2);
    top = Math.min(top, item.y - height / 2);
    bottom = Math.max(bottom, item.y + height / 2);
  }
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    scale: Math.min(
      1,
      Math.max(1, viewport.width - 64) / (right - left),
      Math.max(1, viewport.height - 48) / (bottom - top),
    ),
  };
}

export function boardWire(from: MediaPoint, to: MediaPoint) {
  'worklet';
  const handle = Math.max(48, Math.abs(to.x - from.x) * 0.46);
  return `M${from.x},${from.y} C${from.x + handle},${from.y} ${to.x - handle},${to.y} ${to.x},${to.y}`;
}

export function resolveDrop(drag: BoardDrag, items: readonly BoardItem[], height: number) {
  'worklet';
  if (!drag.port)
    return { type: 'move', id: drag.item.id, point: cardCenter(drag.item, drag) } as const;
  const target = hitBoard(items, null, drag.point, height, 1, drag.item.id)?.item;
  if (!target)
    return { type: 'port', id: drag.item.id, port: drag.port, point: drag.point } as const;
  return drag.port === 'output'
    ? ({ type: 'connect', from: drag.item.id, to: target.id } as const)
    : ({ type: 'connect', from: target.id, to: drag.item.id } as const);
}
