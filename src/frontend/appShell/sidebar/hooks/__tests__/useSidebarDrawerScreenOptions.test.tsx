import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { SidebarColumn } from '../../resolveSidebarColumn';
import { useSidebarDrawerScreenOptions } from '../useSidebarDrawerScreenOptions';

let mockCanDock = false;
let mockColumn: SidebarColumn = { kind: 'inactive' };
let mockHasLocalEdgeBack = false;
let mockIsCompactDrawerLeading = false;
let mockIsShellNavVisible = true;
let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockShellMode: 'compact-dock' | 'vertical-rail' | 'wide-rail' = 'compact-dock';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperties(Object.create(actual), {
    Platform: {
      enumerable: true,
      value: {
        get OS() {
          return mockPlatformOS;
        },
        select: <T,>(specifics: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          specifics[mockPlatformOS] ?? specifics.default,
      },
    },
    useWindowDimensions: {
      enumerable: true,
      value: () => ({ height: 852, width: 393 }),
    },
  });
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
}));

jest.mock('@/frontend/appShell/layout', () => ({
  useCanDockSidebar: () => mockCanDock,
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useHasLocalEdgeBack: () => mockHasLocalEdgeBack,
  useNavigationShellInteraction: () => ({ dragState: null }),
  useNavigationShellLayout: () => ({
    isCompactDrawerLeading: mockIsCompactDrawerLeading,
    shellMode: mockShellMode,
  }),
  useNavigationShellVisibility: () => ({ isShellNavVisible: mockIsShellNavVisible }),
}));

jest.mock('../../SidebarColumn', () => ({
  useSidebarColumn: () => ({ column: mockColumn }),
}));

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => ['#ffffff', '#f5f5f5', '#e5e5e5', '#00000066'],
}));

jest.mock('@/frontend/utils/constants', () => ({
  appSidebar: { swipeActivationDistance: 24 },
}));

function ScreenOptionsHost(_props: { options: ReturnType<typeof useSidebarDrawerScreenOptions> }) {
  return null;
}

function ScreenOptionsProbe() {
  const options = useSidebarDrawerScreenOptions();
  return <ScreenOptionsHost options={options} />;
}

describe('useSidebarDrawerScreenOptions', () => {
  let renderer: ReactTestRenderer | undefined;

  const latestScreenOptions = () => renderer!.root.findByType(ScreenOptionsHost).props.options;

  beforeEach(() => {
    mockCanDock = false;
    mockColumn = { kind: 'inactive' };
    mockHasLocalEdgeBack = false;
    mockIsCompactDrawerLeading = false;
    mockIsShellNavVisible = true;
    mockPlatformOS = 'ios';
    mockShellMode = 'compact-dock';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('updates drawerStyle.pointerEvents on compact inactive <-> overlay transitions without changing swipeEnabled', () => {
    act(() => {
      renderer = create(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(false);
    expect(latestScreenOptions().drawerStyle).toMatchObject({
      pointerEvents: 'none',
      width: 393,
    });

    mockColumn = { kind: 'overlay' };
    act(() => {
      renderer!.update(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(false);
    expect(latestScreenOptions().drawerStyle).toMatchObject({
      pointerEvents: 'auto',
      width: 393,
    });

    mockColumn = { kind: 'inactive' };
    act(() => {
      renderer!.update(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(false);
    expect(latestScreenOptions().drawerStyle).toMatchObject({
      pointerEvents: 'none',
      width: 393,
    });
  });

  it('preserves screenOptions object identity across re-renders with unchanged dependencies', () => {
    act(() => {
      renderer = create(<ScreenOptionsProbe />);
    });
    const firstOptions = latestScreenOptions();

    act(() => {
      renderer!.update(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions()).toBe(firstOptions);
  });

  it('blocks drawer swipe when shell nav is hidden (e.g. during multi-select)', () => {
    mockColumn = { kind: 'overlay' };
    mockIsCompactDrawerLeading = true;
    mockIsShellNavVisible = true;

    act(() => {
      renderer = create(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(true);

    mockIsShellNavVisible = false;
    act(() => {
      renderer!.update(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(false);
  });

  it('blocks drawer swipe while a focused local edge-back handler is active', () => {
    mockColumn = { kind: 'overlay' };
    mockIsCompactDrawerLeading = true;
    mockIsShellNavVisible = true;
    mockHasLocalEdgeBack = false;

    act(() => {
      renderer = create(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(true);

    mockHasLocalEdgeBack = true;
    act(() => {
      renderer!.update(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(false);
  });

  it('keeps drawer swipe enabled on Android even while a local back handler is active', () => {
    mockPlatformOS = 'android';
    mockColumn = { kind: 'overlay' };
    mockIsCompactDrawerLeading = true;
    mockIsShellNavVisible = true;
    mockHasLocalEdgeBack = true;

    act(() => {
      renderer = create(<ScreenOptionsProbe />);
    });
    expect(latestScreenOptions().swipeEnabled).toBe(true);
  });
});
