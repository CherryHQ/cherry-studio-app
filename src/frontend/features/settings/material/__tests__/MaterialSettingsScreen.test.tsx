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
let mockPreparedPackReady = true;
const mockColorScheme: 'light' | 'dark' = 'dark';
const mockSetThemeId = jest.fn(async () => {});
const mockToastShow = jest.fn();
const mockHapticsLight = jest.fn();
const mockUseShaderClock = jest.fn((_args?: unknown) => ({
  get: () => 0,
  set: jest.fn(),
  value: 0,
}));

const mockThinkingDecoration = jest.fn((_props?: Record<string, unknown>) => null);
const mockVoiceRenderer = jest.fn((_props?: Record<string, unknown>) => null);
const mockComposerDecoration = jest.fn((_props?: Record<string, unknown>) => null);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: mockColorScheme }),
}));

jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: number) => ({ get: () => initial, set: jest.fn(), value: initial }),
}));

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockThemeId, mockSetThemeId],
}));

jest.mock('@/frontend/appShell/speechPlayback/useLiveReducedMotion', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: () => mockHapticsLight() },
}));

jest.mock('@cherrystudio/ui/visual-theme-packs', () => ({
  usePreparedVisualThemePack: (id: string) =>
    mockPreparedPackReady && id !== 'default'
      ? {
          id,
          surfaces: {
            composer: (props: Record<string, unknown>) => {
              mockComposerDecoration(props);
              return null;
            },
            thinking: (props: Record<string, unknown>) => {
              mockThinkingDecoration(props);
              return null;
            },
            voice: (props: Record<string, unknown>) => {
              mockVoiceRenderer(props);
              return null;
            },
          },
        }
      : null,
  useShaderClock: (args: unknown) => mockUseShaderClock(args),
}));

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
  mockPreparedPackReady = true;
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('locks selection to default, shows footer hint, and pauses shader previews when Reduce Motion is on', () => {
  mockReducedMotion = true;
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const page = renderer!.root.findByType('SettingsScrollPage' as never);
  expect(page.props.headerProps).toEqual({ title: 'settings.visualTheme.title' });

  const section = renderer!.root.findByType('Section' as never);
  expect(section.props.footer).toBe('settings.visualTheme.reducedMotionHint');

  const defaultOption = renderer!.root.findByProps({ testID: 'visual-theme-option-default' });
  const livingOption = renderer!.root.findByProps({ testID: 'visual-theme-option-living-light' });
  const mercuryOption = renderer!.root.findByProps({
    testID: 'visual-theme-option-liquid-mercury',
  });
  const stardustOption = renderer!.root.findByProps({
    testID: 'visual-theme-option-kinetic-stardust',
  });
  const solarOption = renderer!.root.findByProps({ testID: 'visual-theme-option-solar-amber' });

  expect(defaultOption.props.accessibilityState).toEqual({ checked: true, disabled: false });
  for (const gpuOption of [livingOption, mercuryOption, stardustOption, solarOption]) {
    expect(gpuOption.props.disabled).toBe(true);
    expect(gpuOption.props.accessibilityState).toEqual({ checked: false, disabled: true });
  }

  expect(mockUseShaderClock).toHaveBeenCalledWith({
    paused: true,
    reducedMotion: true,
    tier: 'ambient',
  });
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, reducedMotion: true }),
  );
  expect(mockComposerDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ cornerRadius: 16, paused: true, reducedMotion: true }),
  );

  act(() => {
    livingOption.props.onPress();
  });
  expect(mockSetThemeId).not.toHaveBeenCalled();
  expect(mockHapticsLight).not.toHaveBeenCalled();
});

test('switches material immediately with haptics and renders larger page preview metrics when Reduce Motion is off', async () => {
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const section = renderer!.root.findByType('Section' as never);
  expect(section.props.footer).toBeUndefined();

  const rows = renderer!.root.findAll(
    (node) => typeof node.type === 'string' && node.props.testID === 'material-theme-row',
  );
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.children).toHaveLength(2);
  }
  expect(
    renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'material-theme-row-spacer',
    ),
  ).toHaveLength(1);

  const defaultOption = renderer!.root.findByProps({ testID: 'visual-theme-option-default' });
  const livingOption = renderer!.root.findByProps({ testID: 'visual-theme-option-living-light' });

  expect(livingOption.props.accessibilityState).toEqual({ checked: true, disabled: false });
  expect(defaultOption.props.accessibilityState).toEqual({ checked: false, disabled: false });

  expect(mockUseShaderClock).toHaveBeenCalledWith({
    paused: false,
    reducedMotion: false,
    tier: 'ambient',
  });
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ colorScheme: 'dark', paused: false, reducedMotion: false }),
  );
  expect(mockVoiceRenderer).toHaveBeenCalledWith(
    expect.objectContaining({
      colorScheme: 'dark',
      height: 56,
      paused: false,
      placement: 'stage',
      width: 160,
    }),
  );
  expect(mockComposerDecoration).toHaveBeenCalledWith(
    expect.objectContaining({
      colorScheme: 'dark',
      cornerRadius: 16,
      paused: false,
      reducedMotion: false,
    }),
  );

  act(() => {
    livingOption.props.onPress();
  });
  expect(mockSetThemeId).not.toHaveBeenCalled();

  await act(async () => {
    defaultOption.props.onPress();
  });
  expect(mockHapticsLight).toHaveBeenCalledTimes(1);
  expect(mockSetThemeId).toHaveBeenCalledWith('default');

  for (const nextId of ['liquid-mercury', 'kinetic-stardust', 'solar-amber'] as const) {
    const card = renderer!.root.findByProps({ testID: `visual-theme-option-${nextId}` });
    await act(async () => {
      card.props.onPress();
    });
    expect(mockSetThemeId).toHaveBeenLastCalledWith(nextId);
  }
});

test('pauses pack previews when route loses focus even with Reduce Motion off', () => {
  mockFocused = false;
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  expect(mockUseShaderClock).toHaveBeenCalledWith({
    paused: true,
    reducedMotion: false,
    tier: 'ambient',
  });
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, reducedMotion: false }),
  );
  expect(mockVoiceRenderer).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, reducedMotion: false }),
  );
  expect(mockComposerDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, reducedMotion: false }),
  );
});

test('renders static fallback preview while pack shaders prewarm asynchronously', () => {
  mockPreparedPackReady = false;
  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  expect(mockThinkingDecoration).not.toHaveBeenCalled();
  expect(mockVoiceRenderer).not.toHaveBeenCalled();
  expect(mockComposerDecoration).not.toHaveBeenCalled();
});

test('shows danger toast when saving material fails', async () => {
  mockThemeId = 'default';
  mockSetThemeId.mockRejectedValueOnce(new Error('disk error'));

  act(() => {
    renderer = create(<MaterialSettingsScreen />);
  });

  const livingOption = renderer!.root.findByProps({ testID: 'visual-theme-option-living-light' });

  await act(async () => {
    livingOption.props.onPress();
  });

  expect(mockSetThemeId).toHaveBeenCalledWith('living-light');
  expect(mockToastShow).toHaveBeenCalledWith({
    label: 'settings.visualTheme.saveFailed',
    variant: 'danger',
  });
});
