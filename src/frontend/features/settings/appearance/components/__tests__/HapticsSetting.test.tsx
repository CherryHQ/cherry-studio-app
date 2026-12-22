import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceDefaults } from '@/shared/data/preference';

import { HapticsSetting } from '../HapticsSetting';

let mockIsHapticsEnabled = true;
const mockSetHapticsEnabled = jest.fn<Promise<void>, [boolean]>();
const mockToastShow = jest.fn();

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => {
    if (key !== 'ui.haptics.enabled') throw new Error(`Unexpected preference: ${key}`);
    return [mockIsHapticsEnabled, mockSetHapticsEnabled];
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    Section: {
      SwitchItem: (props: object) => React.createElement('SwitchItem', props),
    },
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

describe('HapticsSetting', () => {
  let renderer: ReactTestRenderer | undefined;
  const switchItem = () => renderer!.root.findByType('SwitchItem' as never);
  const mount = () => {
    act(() => {
      renderer = create(<HapticsSetting />);
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsHapticsEnabled = PreferenceDefaults['ui.haptics.enabled'];
    mockSetHapticsEnabled.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('starts enabled by default and persists both switch states', async () => {
    mount();
    expect(HapticsSetting.sectionItem).toBe(true);
    expect(switchItem().props.testID).toBe('settings-haptics');
    expect(switchItem().props.label).toBe('settings.haptics.title');
    expect(switchItem().props.value).toBe(true);

    await act(async () => switchItem().props.onValueChange(false));
    expect(mockSetHapticsEnabled).toHaveBeenLastCalledWith(false, undefined);
    mockIsHapticsEnabled = false;
    act(() => renderer!.update(<HapticsSetting />));
    expect(switchItem().props.value).toBe(false);

    await act(async () => switchItem().props.onValueChange(true));
    expect(mockSetHapticsEnabled).toHaveBeenLastCalledWith(true, undefined);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  test('disables the switch until the preference write finishes', async () => {
    let finishSave!: () => void;
    mockSetHapticsEnabled.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    mount();
    act(() => switchItem().props.onValueChange(false));
    expect(switchItem().props.disabled).toBe(true);

    await act(async () => finishSave());
    expect(switchItem().props.disabled).toBe(false);
  });

  test('shows a translated error toast and retains the saved value when saving fails', async () => {
    mockIsHapticsEnabled = true;
    mockSetHapticsEnabled.mockRejectedValueOnce(new Error('write failed'));
    mount();

    await act(async () => switchItem().props.onValueChange(false));

    expect(switchItem().props.value).toBe(true);
    expect(switchItem().props.disabled).toBe(false);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'settings.haptics.saveFailed',
      variant: 'danger',
    });
  });
});
