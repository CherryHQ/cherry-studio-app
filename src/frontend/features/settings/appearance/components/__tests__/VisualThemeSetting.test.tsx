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

jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('@cherrystudio/ui/layout', () => {
  const React = jest.requireActual('react');
  return {
    Inline: (props: Record<string, unknown>) =>
      React.createElement('Inline', props, props.children as React.ReactNode),
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  function MockSectionItem(props: Record<string, unknown>) {
    return React.createElement('SectionItem', props, props.trailing as React.ReactNode);
  }
  return {
    Glyph: (props: Record<string, unknown>) => React.createElement('Glyph', props),
    Section: { Item: MockSectionItem },
    Typography: {
      Body: (props: Record<string, unknown>) =>
        React.createElement('TypographyBody', props, props.children as React.ReactNode),
    },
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

  const valueText = renderer!.root.findByType('TypographyBody' as never);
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

  const valueText = renderer!.root.findByType('TypographyBody' as never);
  expect(valueText.props.children).toBe('settings.visualTheme.option.default');

  const item = renderer!.root.findByProps({ testID: 'settings-visual-theme' });
  act(() => {
    item.props.onPress();
  });
  expect(mockPush).toHaveBeenCalledWith('/settings/material');
});

test.each([
  ['liquid-mercury', 'settings.visualTheme.option.liquidMercury'],
  ['kinetic-stardust', 'settings.visualTheme.option.kineticStardust'],
  ['solar-amber', 'settings.visualTheme.option.solarAmber'],
] as const)('displays localized name for %s', (themeId, expectedKey) => {
  mockThemeId = themeId;
  act(() => {
    renderer = create(<VisualThemeSetting />);
  });

  expect(renderer!.root.findByType('TypographyBody' as never).props.children).toBe(expectedKey);
});
