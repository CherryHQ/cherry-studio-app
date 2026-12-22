import { resolveFilePaneWidth, resolveWindowClass } from '../window-class';

const noInsets = { insetLeft: 0, insetRight: 0, textScale: 1 };

describe('resolveWindowClass', () => {
  test.each([
    [402, 'compact'],
    [744, 'compact'],
    [799, 'compact'],
    [800, 'wide'],
    [820, 'wide'],
    [1440, 'wide'],
  ] as const)('places a %ipt window in the %s class', (width, windowClass) => {
    expect(resolveWindowClass({ ...noInsets, width })).toBe(windowClass);
  });

  test('subtracts each side of an asymmetric safe area', () => {
    expect(resolveWindowClass({ ...noInsets, insetRight: 72, width: 840 })).toBe('compact');
    expect(resolveWindowClass({ ...noInsets, insetLeft: 30, insetRight: 10, width: 840 })).toBe(
      'wide',
    );
  });

  test('needs a wider window as text grows, but never narrows the threshold for smaller text', () => {
    expect(resolveWindowClass({ ...noInsets, textScale: 1.25, width: 1000 })).toBe('wide');
    expect(resolveWindowClass({ ...noInsets, textScale: 1.25, width: 834 })).toBe('compact');
    expect(resolveWindowClass({ ...noInsets, textScale: 0.85, width: 760 })).toBe('compact');
  });

  test('keeps large-phone landscape windows compact while tablets stay wide', () => {
    expect(
      resolveWindowClass({
        height: 430,
        insetLeft: 59,
        insetRight: 59,
        textScale: 1,
        width: 932,
      }),
    ).toBe('compact');
    expect(
      resolveWindowClass({
        height: 768,
        insetLeft: 0,
        insetRight: 0,
        textScale: 1,
        width: 1024,
      }),
    ).toBe('wide');
  });
});

describe('resolveFilePaneWidth', () => {
  test.each([
    [800, 360],
    [930, 400],
    [1160, 499],
    [1600, 520],
  ])('gives %ipt of content a %ipt file pane', (contentWidth, paneWidth) => {
    expect(resolveFilePaneWidth(contentWidth)).toBe(paneWidth);
  });
});
