import { ScrollView, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SettingsScrollPage } from '../SettingsScrollPage';

let mockPlatformOS: 'ios' | 'android' = 'ios';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperty(Object.create(actual), 'Platform', {
    value: Object.defineProperties(Object.create(actual.Platform), {
      OS: { get: () => mockPlatformOS },
      select: {
        value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[mockPlatformOS] ?? spec.default,
      },
    }),
  });
});

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: (string | false | null | undefined)[]) => values.filter(Boolean).join(' '),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 48 }),
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => 44,
}));

describe('SettingsScrollPage', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockPlatformOS = 'ios';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it.each([
    ['ios', 'standard', 20, 64],
    ['ios', 'overview', 24, 44],
    ['android', 'standard', 54, 64],
    ['android', 'overview', 58, 44],
  ] as const)(
    'combines safe area and speech clearance on %s for %s',
    (platform, layout, paddingBottom, paddingTop) => {
      mockPlatformOS = platform;
      act(() => {
        renderer = create(
          <SettingsScrollPage layout={layout} headerProps={{ title: 'General' }}>
            <View />
          </SettingsScrollPage>,
        );
      });

      const scrollView = renderer!.root.findByType(ScrollView);
      expect(scrollView.props.contentContainerStyle).toEqual({
        paddingBottom,
        paddingTop,
      });
    },
  );
});
