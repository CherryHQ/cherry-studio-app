import { CONTENT_WIDTH_CLASSES, layoutWidths } from '../content-width';
import { SHEET_GEOMETRY } from '../sheet-geometry';

it.each([
  ['compact', 460],
  ['sheet', 720],
  ['reading', 720],
  ['wide', 800],
  ['gallery', 880],
] as const)('keeps the %s column and native limit at %i points', (name, width) => {
  expect(layoutWidths[name]).toBe(width);
  expect(CONTENT_WIDTH_CLASSES[name]).toBe(`w-full max-w-${width / 4}`);
});

it('uses the sheet width for native sheet geometry', () => {
  expect(SHEET_GEOMETRY.maxWidth).toBe(layoutWidths.sheet);
});
