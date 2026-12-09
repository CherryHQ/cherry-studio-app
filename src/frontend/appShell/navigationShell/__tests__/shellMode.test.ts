import {
  DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT,
  resolveFloatingDockBottomPadding,
  resolveFloatingDockClearance,
  resolveNavigationShellMode,
  usesNativeCompactTabBar,
} from '../shellMode';

describe('resolveNavigationShellMode', () => {
  test('selects compact-dock on standard phones and narrow windows', () => {
    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 874,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 59,
        width: 402,
        windowClass: 'compact',
      }),
    ).toBe('compact-dock');
  });

  test('keeps symmetric landscape notched phones on compact-dock instead of vertical-rail', () => {
    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 393,
        insetLeft: 59,
        insetRight: 59,
        insetTop: 0,
        width: 852,
        windowClass: 'compact',
      }),
    ).toBe('compact-dock');
  });

  test('selects wide-rail on tablets and compact-dock on narrow iPad Split View', () => {
    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 834,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 24,
        width: 1210,
        windowClass: 'wide',
      }),
    ).toBe('wide-rail');

    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 1024,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 24,
        width: 375,
        windowClass: 'compact',
      }),
    ).toBe('compact-dock');
  });

  test('selects vertical-rail when OS bar occupies only the trailing edge on Duo', () => {
    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 626,
        insetLeft: 0,
        insetRight: 58,
        insetTop: 0,
        width: 890,
        windowClass: 'wide',
      }),
    ).toBe('vertical-rail');

    expect(
      resolveNavigationShellMode({
        fold: null,
        height: 678,
        insetLeft: 0,
        insetRight: 54,
        insetTop: 0,
        width: 466,
        windowClass: 'compact',
      }),
    ).toBe('vertical-rail');
  });

  test('handles foldable hinge postures for side-by-side compact vs horizontal across', () => {
    // Vertical hinge with side-by-side layout on a compact window uses vertical rail
    expect(
      resolveNavigationShellMode({
        fold: { height: 678, width: 20, x: 420, y: 0 },
        height: 678,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 0,
        width: 860,
        windowClass: 'compact',
      }),
    ).toBe('vertical-rail');

    // Horizontal fold spanning width across a compact window stays compact-dock
    expect(
      resolveNavigationShellMode({
        fold: { height: 20, width: 466, x: 0, y: 320 },
        height: 678,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 0,
        width: 466,
        windowClass: 'compact',
      }),
    ).toBe('compact-dock');

    // Wide unfolded foldable without trailing system inset promotes to wide-rail
    expect(
      resolveNavigationShellMode({
        fold: { height: 20, width: 890, x: 0, y: 400 },
        height: 820,
        insetLeft: 0,
        insetRight: 0,
        insetTop: 20,
        width: 890,
        windowClass: 'wide',
      }),
    ).toBe('wide-rail');
  });
});

describe('floating dock bottom padding and clearance', () => {
  test('gives Android system gesture and 3-button bars extra breathing room', () => {
    // Android gesture navigation (~24dp inset)
    expect(resolveFloatingDockBottomPadding(24, 'android')).toBe(32);
    expect(resolveFloatingDockClearance(46, 24, 'android')).toBe(70);

    // Android 3-button navigation (~48dp inset)
    expect(resolveFloatingDockBottomPadding(48, 'android')).toBe(56);
    expect(resolveFloatingDockClearance(46, 48, 'android')).toBe(70);

    // Zero bottom inset still maintains minimum padding
    expect(resolveFloatingDockBottomPadding(0, 'android')).toBe(12);
    expect(resolveFloatingDockClearance(46, 0, 'android')).toBe(74);
  });

  test('uses the measured height above the window safe area on iOS and keeps Web clearance', () => {
    expect(usesNativeCompactTabBar('ios')).toBe(true);
    expect(usesNativeCompactTabBar('android')).toBe(false);
    expect(resolveFloatingDockClearance(DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT, 34, 'ios')).toBe(72);
    expect(resolveFloatingDockClearance(DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT, 34, 'ios', true)).toBe(
      66,
    );
    expect(resolveFloatingDockClearance(56, 0, 'ios')).toBe(72);
    expect(resolveFloatingDockClearance(44, 34, 'ios')).toBe(60);
    expect(resolveFloatingDockClearance(-1, 34, 'ios')).toBe(16);
    expect(resolveFloatingDockClearance(-1, 34, 'ios', true)).toBe(10);
    expect(resolveFloatingDockClearance(46, 34, 'web')).toBe(46);
    expect(resolveFloatingDockClearance(46, 0, 'web')).toBe(74);
  });
});
