import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VisualThemeSetting } from '../VisualThemeSetting';

let mockThemeId:
  | 'default'
  | 'living-light'
  | 'liquid-mercury'
  | 'kinetic-stardust'
  | 'solar-amber' = 'living-light';
let mockReducedMotion = false;
const mockPush = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const React = jest.requireActual('react');
  return function MockChevronRightIcon() {
    return React.createElement('ChevronRightIcon');
  };
});

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockThemeId],
}));

jest.mock('@/frontend/appShell/speechPlayback/useLiveReducedMotion', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  function MockSectionItem(props: Record<string, unknown>) {
    return React.createElement('SectionItem', props, props.trailing as React.ReactNode);
  }
  return {
    Section: { Item: MockSectionItem },
  };
});

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockThemeId = 'living-light';
  mockReducedMotion = false;
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('shows active material label and navigates to /settings/material on press', () => {
  act(() => {
    renderer = create(<VisualThemeSetting />);
  });

  const item = renderer!.root.findByProps({ testID: 'settings-visual-theme' });
  expect(item.props.label).toBe('settings.visualTheme.title');

  const valueText = renderer!.root.findByType('Text' as never);
  expect(valueText.props.children).toBe('settings.visualTheme.option.livingLight');

  act(() => {
    item.props.onPress();
  });
  expect(mockPush).toHaveBeenCalledWith('/settings/material');
});

test('displays default when Reduce Motion is enabled while still opening /settings/material', () => {
  mockReducedMotion = true;
  act(() => {
    renderer = create(<VisualThemeSetting />);
  });

  const valueText = renderer!.root.findByType('Text' as never);
  expect(valueText.props.children).toBe('settings.visualTheme.option.default');

  const item = renderer!.root.findByProps({ testID: 'settings-visual-theme' });
  act(() => {
    item.props.onPress();
  });
  expect(mockPush).toHaveBeenCalledWith('/settings/material');
});

test('displays localized labels for newly registered materials', () => {
  for (const [id, key] of [
    ['liquid-mercury', 'settings.visualTheme.option.liquidMercury'],
    ['kinetic-stardust', 'settings.visualTheme.option.kineticStardust'],
    ['solar-amber', 'settings.visualTheme.option.solarAmber'],
  ] as const) {
    mockThemeId = id;
    act(() => {
      renderer = create(<VisualThemeSetting />);
    });
    const valueText = renderer!.root.findByType('Text' as never);
    expect(valueText.props.children).toBe(key);
  }
});
