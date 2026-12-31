import { getMessageMenuLayout } from '../message-menu-layout';

const viewport = {
  width: 390,
  height: 844,
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
  keyboardHeight: 0,
  preferredWidth: 200,
  rows: 6,
  fixedHeight: 90,
  fontScale: 1,
};
const press = (pageY: number) => ({ pageX: 100, pageY, width: 0, height: 0 });

describe('message menu placement', () => {
  test('sits beside a short bubble and keeps a fixed right margin', () => {
    const box = { pageY: 110, pageX: 240, width: 120, height: 72 };
    const menu = getMessageMenuLayout({ ...viewport, anchor: press(135), message: box });
    expect(menu.top).toBe(box.pageY + box.height + 14);
    expect(menu.right).toBe(14);
    expect(menu.width).toBe(200);
  });

  test('tracks the pressed line even when both ends of the reply are off screen', () => {
    const message = { pageY: -1800, pageX: 14, width: 362, height: 5000 };
    const upper = getMessageMenuLayout({ ...viewport, anchor: press(200), message });
    const lower = getMessageMenuLayout({ ...viewport, anchor: press(630), message });
    expect(upper.top).toBe(226);
    expect(lower.opensAbove).toBe(true);
    expect(lower.top + lower.maxHeight).toBe(604);
  });

  test('fits whole rows between the safe area and keyboard while keeping fixed controls', () => {
    const menu = getMessageMenuLayout({
      ...viewport,
      height: 670,
      keyboardHeight: 308,
      anchor: press(182),
    });
    expect(menu.top).toBeGreaterThanOrEqual(viewport.insets.top + 8);
    expect(menu.top + menu.maxHeight).toBeLessThanOrEqual(670 - 308 - 8);
    expect(menu.maxHeight).toBe(12 + 90 + 4 * 44);
  });

  test('uses the reported transcript header and dock, without counting keyboard lift twice', () => {
    const menu = getMessageMenuLayout({
      ...viewport,
      anchor: press(236),
      keyboardHeight: 300,
      bottomInset: 402,
      topInset: 104,
    });
    expect(menu.top).toBeGreaterThanOrEqual(112);
    expect(menu.top + menu.maxHeight).toBeLessThanOrEqual(434);
    expect(menu.maxHeight).toBeGreaterThanOrEqual(12 + 90 + 3 * 44);
  });

  test('fits a file-only question with one share action and its timestamp', () => {
    const menu = getMessageMenuLayout({
      ...viewport,
      anchor: press(300),
      rows: 1,
      fixedHeight: 35,
      preferredWidth: 168,
    });
    expect(menu.maxHeight).toBe(12 + 44 + 35);
    expect(menu.width).toBe(168);
  });
});
