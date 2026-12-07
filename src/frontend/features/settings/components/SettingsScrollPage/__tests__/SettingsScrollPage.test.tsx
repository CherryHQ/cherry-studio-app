import { ScrollView, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SettingsScrollPage } from '../SettingsScrollPage';

let mockInsets = { bottom: 24, left: 0, right: 0, top: 32 };
let mockSpeechInset = 0;

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: (string | false | null | undefined)[]) => values.filter(Boolean).join(' '),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => mockSpeechInset,
}));

describe('SettingsScrollPage', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockInsets = { bottom: 24, left: 0, right: 0, top: 32 };
    mockSpeechInset = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('includes bottom safe area and breathing padding alongside top speech inset', () => {
    mockInsets = { bottom: 34, left: 0, right: 0, top: 48 };
    mockSpeechInset = 44;

    act(() => {
      renderer = create(
        <SettingsScrollPage headerProps={{ title: 'General' }}>
          <View />
        </SettingsScrollPage>,
      );
    });

    const scrollView = renderer!.root.findByType(ScrollView);
    expect(scrollView.props.contentContainerStyle).toEqual({
      paddingBottom: 54,
      paddingTop: 64,
    });
  });
});
