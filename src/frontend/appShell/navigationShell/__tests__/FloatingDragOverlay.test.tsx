import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FloatingDragOverlay } from '../FloatingDragOverlay';

const mockUseNavigationShellLayout = jest.fn(() => ({ pinnedTabs: [] }));
const mockUseAnimatedStyle = jest.fn();

jest.mock('../state', () => ({
  useNavigationShellInteraction: () => ({ dragState: null, dragPosition: null }),
  useNavigationShellLayout: () => mockUseNavigationShellLayout(),
}));
jest.mock('../NavIcon', () => ({ NavIcon: () => null }));
jest.mock('@cherrystudio/ui/components', () => ({
  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  Surface: () => null,
}));
jest.mock('@cherrystudio/ui/motion', () => ({
  duration: { fast: 200 },
  easing: { settle: 'settle' },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => 'currentColor' }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {},
  ReduceMotion: { System: 'system' },
  useAnimatedStyle: () => mockUseAnimatedStyle(),
  useSharedValue: () => ({ set: () => {} }),
  withTiming: (value: number) => value,
}));

test('skips layout and animation hooks without an active drag', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<FloatingDragOverlay />);
  });

  expect(renderer!.toJSON()).toBeNull();
  expect(mockUseNavigationShellLayout).not.toHaveBeenCalled();
  expect(mockUseAnimatedStyle).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});
