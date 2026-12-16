import { ScrollView, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SettingsScrollPage } from '../SettingsScrollPage';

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

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it.each([
    ['standard', 54, 64],
    ['overview', 58, 44],
  ] as const)(
    'combines safe area and speech clearance for %s',
    (layout, paddingBottom, paddingTop) => {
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
