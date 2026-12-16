import { ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PluginPage } from '../components/PluginPage';
import { PluginListScreen } from '../PluginListScreen';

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

jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 56,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-keyboard-controller', () => ({
  KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useRootNavigationDockClearance: () => 68,
}));

jest.mock('../components/BuiltinToolGroup', () => ({
  BuiltinToolGroup: () => null,
}));
jest.mock('../components/McpServerGroup', () => ({
  McpServerGroup: () => null,
}));
jest.mock('../components/PluginCatalogGroup', () => ({
  PluginCatalogGroup: () => null,
}));
jest.mock('../components/SshConnectionGroup', () => ({
  SshConnectionGroup: () => null,
}));

describe('PluginListScreen & PluginPage', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPlatformOS = 'ios';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('PluginListScreen uses automatic inset adjustment without double-counting bottom safe area on iOS', () => {
    act(() => {
      renderer = create(<PluginListScreen />);
    });

    expect(renderer!.root.findByType(ScrollView).props).toMatchObject({
      alwaysBounceVertical: false,
      contentContainerStyle: { paddingBottom: 92 },
      contentInsetAdjustmentBehavior: 'automatic',
      showsVerticalScrollIndicator: false,
    });
  });

  test('PluginListScreen keeps bottom safe area inset on Android', () => {
    mockPlatformOS = 'android';
    act(() => {
      renderer = create(<PluginListScreen />);
    });

    expect(renderer!.root.findByType(ScrollView).props).toMatchObject({
      alwaysBounceVertical: false,
      contentContainerStyle: { paddingBottom: 126 },
      contentInsetAdjustmentBehavior: 'automatic',
      showsVerticalScrollIndicator: false,
    });
  });

  test('PluginPage defaults to never inset adjustment for opaque child screens', () => {
    act(() => {
      renderer = create(
        <PluginPage>
          <Text>child</Text>
        </PluginPage>,
      );
    });

    expect(renderer!.root.findByType(ScrollView).props).toMatchObject({
      alwaysBounceVertical: false,
      contentContainerStyle: { paddingBottom: 126 },
      contentInsetAdjustmentBehavior: 'never',
      showsVerticalScrollIndicator: false,
    });
  });
});
