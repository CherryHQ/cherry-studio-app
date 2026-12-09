import type {
  MaterialGalleryOption,
  MaterialGalleryProps,
} from '@cherrystudio/ui/visual-theme-packs';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import MaterialSettingsScreen from '../MaterialSettingsScreen';

let mockThemeId:
  | 'default'
  | 'living-light'
  | 'liquid-mercury'
  | 'kinetic-stardust'
  | 'solar-amber' = 'living-light';
let mockReducedMotion = false;
let mockFocused = true;
const mockSetThemeId = jest.fn(async () => {});
const mockToastShow = jest.fn();
const mockHapticsLight = jest.fn();
const mockMaterialGalleryRender = jest.fn<void, [MaterialGalleryProps]>();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockThemeId, mockSetThemeId],
}));

jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: () => mockHapticsLight() },
}));

jest.mock('@cherrystudio/ui/visual-theme-packs', () => {
  const React = jest.requireActual('react');
  return {
    MaterialGallery: function MockMaterialGallery(props: MaterialGalleryProps) {
      mockMaterialGalleryRender(props);
      return React.createElement('MaterialGallery', props);
    },
  };
});

jest.mock('../../components/SettingsScrollPage', () => {
  const React = jest.requireActual('react');
  function MockSettingsScrollPage(props: Record<string, unknown>) {
    return React.createElement('SettingsScrollPage', props, props.children as React.ReactNode);
  }
  return { SettingsScrollPage: MockSettingsScrollPage };
});

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  function MockSectionItem(props: Record<string, unknown>) {
    return React.createElement('SectionItem', props, props.children as React.ReactNode);
  }
  function MockSection(props: Record<string, unknown>) {
    return React.createElement('Section', props, props.children as React.ReactNode);
  }
  return {
    Section: Object.assign(MockSection, { Item: MockSectionItem }),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockThemeId = 'living-light';
  mockReducedMotion = false;
  mockFocused = true;
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function getGalleryProps(): MaterialGalleryProps {
  return renderer!.root.findByType('MaterialGallery' as never).props as MaterialGalleryProps;
}

test('locks selection to default, shows footer hint, and pauses gallery when Reduce Motion is on', () => {
  mockReducedMotion = true;
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const page = renderer!.root.findByType('SettingsScrollPage' as never);
  expect(page.props.headerProps).toEqual({ title: 'settings.visualTheme.title' });

  const section = renderer!.root.findByType('Section' as never);
  expect(section.props.footer).toBe('settings.visualTheme.reducedMotionHint');

  const gallery = getGalleryProps();
  expect(gallery.disabled).toBe(true);
  expect(gallery.paused).toBe(true);
  expect(gallery.reducedMotion).toBe(true);
  expect(gallery.selectedId).toBe('default');
  expect(gallery.options.map((opt: MaterialGalleryOption) => opt.id)).toEqual([
    'default',
    'living-light',
    'liquid-mercury',
    'kinetic-stardust',
    'solar-amber',
  ]);
  expect(gallery.options[1]?.accessibilityHint).toBe('settings.visualTheme.reducedMotionHint');

  act(() => {
    gallery.onSelect('living-light');
  });
  expect(mockSetThemeId).not.toHaveBeenCalled();
  expect(mockHapticsLight).not.toHaveBeenCalled();
});

test('switches material immediately with haptics when Reduce Motion is off', async () => {
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const section = renderer!.root.findByType('Section' as never);
  expect(section.props.footer).toBeUndefined();

  const gallery = getGalleryProps();
  expect(gallery.disabled).toBe(false);
  expect(gallery.paused).toBe(false);
  expect(gallery.reducedMotion).toBe(false);
  expect(gallery.selectedId).toBe('living-light');

  act(() => {
    gallery.onSelect('living-light');
  });
  expect(mockSetThemeId).not.toHaveBeenCalled();

  await act(async () => {
    gallery.onSelect('default');
  });
  expect(mockHapticsLight).toHaveBeenCalledTimes(1);
  expect(mockSetThemeId).toHaveBeenCalledWith('default');

  for (const nextId of ['liquid-mercury', 'kinetic-stardust', 'solar-amber'] as const) {
    await act(async () => {
      gallery.onSelect(nextId);
    });
    expect(mockSetThemeId).toHaveBeenLastCalledWith(nextId);
  }
});

test('pauses pack previews when route loses focus even with Reduce Motion off', () => {
  mockFocused = false;
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const gallery = getGalleryProps();
  expect(gallery.paused).toBe(true);
  expect(gallery.reducedMotion).toBe(false);
});

test('shows danger toast when saving material fails', async () => {
  mockThemeId = 'default';
  mockSetThemeId.mockRejectedValueOnce(new Error('disk error'));

  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  await act(async () => {
    getGalleryProps().onSelect('living-light');
  });

  expect(mockSetThemeId).toHaveBeenCalledWith('living-light');
  expect(mockToastShow).toHaveBeenCalledWith({
    label: 'settings.visualTheme.saveFailed',
    variant: 'danger',
  });
});
