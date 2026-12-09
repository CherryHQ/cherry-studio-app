import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VisualThemeBridge } from '../VisualThemeBridge';

let mockThemeId: 'default' | 'living-light' = 'default';
let mockReducedMotion = false;
const mockPrewarm = jest.fn();
const mockPack = { id: 'living-light', surfaces: {} };
const mockResolve = jest.fn((id: string) => (id === 'living-light' ? mockPack : null));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockThemeId, jest.fn()],
}));

jest.mock('@/frontend/appShell/speechPlayback/useLiveReducedMotion', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('@cherrystudio/ui/visual-theme-packs', () => ({
  prewarmVisualThemePack: (id: string) => mockPrewarm(id),
  resolveVisualThemePack: (id: string) => mockResolve(id),
}));

jest.mock('@cherrystudio/ui/shell', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    VisualThemeProvider: ({
      children,
      pack,
      reducedMotion,
    }: {
      children: React.ReactNode;
      pack: { id: string } | null;
      reducedMotion: boolean;
    }) =>
      React.createElement(
        View,
        {
          testID: `bridge-${pack?.id ?? 'default'}-${String(reducedMotion)}`,
        },
        children,
      ),
  };
});

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockThemeId = 'default';
  mockReducedMotion = false;
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('skips pack resolution and shader prewarming when theme is default or Reduce Motion is active', () => {
  act(() => {
    renderer = create(
      <VisualThemeBridge>
        <Text>child</Text>
      </VisualThemeBridge>,
    );
  });
  expect(renderer!.root.findByProps({ testID: 'bridge-default-false' })).toBeTruthy();
  expect(mockResolve).not.toHaveBeenCalled();
  expect(mockPrewarm).not.toHaveBeenCalled();

  mockThemeId = 'living-light';
  act(() => {
    renderer!.update(
      <VisualThemeBridge>
        <Text>child</Text>
      </VisualThemeBridge>,
    );
  });
  expect(renderer!.root.findByProps({ testID: 'bridge-living-light-false' })).toBeTruthy();
  expect(mockPrewarm).toHaveBeenCalledWith('living-light');

  mockPrewarm.mockClear();
  mockReducedMotion = true;
  act(() => {
    renderer!.update(
      <VisualThemeBridge>
        <Text>child</Text>
      </VisualThemeBridge>,
    );
  });
  expect(renderer!.root.findByProps({ testID: 'bridge-default-true' })).toBeTruthy();
  expect(mockPrewarm).not.toHaveBeenCalled();
});
