import { type BoardDrag, fitBoard, hitBoard, resolveDrop } from '../freeform-geometry';

const a = { id: 'a', x: -40, y: 15 };
const b = { id: 'b', x: 260, y: 15 };
const cards = [a, b];
const drag: BoardDrag = { item: a, origin: { x: -30, y: 0 }, point: { x: 100, y: 10 } };

test('preserves the grab offset and accepts negative world coordinates', () => {
  expect(resolveDrop(drag, cards, 160)).toEqual({ type: 'move', id: 'a', point: { x: 90, y: 25 } });
  expect(fitBoard(cards, 160, { width: 310, height: 600 })).toEqual({ x: 110, y: 15, scale: 0.5 });
});
test('orders links by port direction and treats a blank drop as a creation point', () => {
  expect(resolveDrop({ ...drag, port: 'output', point: b }, cards, 160)).toEqual({
    type: 'connect',
    from: 'a',
    to: 'b',
  });
  expect(resolveDrop({ ...drag, port: 'input', point: b }, cards, 160)).toEqual({
    type: 'connect',
    from: 'b',
    to: 'a',
  });
  expect(resolveDrop({ ...drag, port: 'output' }, cards, 160)).toMatchObject({
    type: 'port',
    point: drag.point,
  });
});
test('selected cards take precedence, including the scaled hit region of each port', () => {
  const overlap = [a, { ...b, x: a.x }];
  expect(hitBoard(overlap, null, a, 160, 1)?.item.id).toBe('b');
  expect(hitBoard(overlap, 'a', a, 160, 1)?.item.id).toBe('a');
  expect(hitBoard(cards, 'a', { x: a.x + 112, y: 15 }, 160, 1)?.port).toBe('output');
  expect(hitBoard(cards, 'a', { x: a.x - 112, y: 15 }, 160, 0.6)?.port).toBe('input');
  expect(hitBoard(cards, null, { x: a.x + 112, y: 15 }, 160, 1)).toBeUndefined();
});
