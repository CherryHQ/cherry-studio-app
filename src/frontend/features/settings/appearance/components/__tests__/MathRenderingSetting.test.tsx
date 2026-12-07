import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceDefaults } from '@/shared/data/preference';

import { MathRenderingSetting } from '../MathRenderingSetting';

let mockIsMathRenderingEnabled = true;
const mockSetMathRenderingEnabled = jest.fn<Promise<void>, [boolean]>();
const mockToastShow = jest.fn();

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => {
    if (key !== 'chat.math_rendering.enabled') throw new Error(`Unexpected preference: ${key}`);
    return [mockIsMathRenderingEnabled, mockSetMathRenderingEnabled];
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

describe('MathRenderingSetting', () => {
  let renderer: ReactTestRenderer | undefined;
  const switchItem = () => renderer!.root.findByType('SwitchItem' as never);
  const mount = () => {
    act(() => {
      renderer = create(<MathRenderingSetting />);
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsMathRenderingEnabled = PreferenceDefaults['chat.math_rendering.enabled'];
    mockSetMathRenderingEnabled.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('starts enabled by default and saves both switch values', async () => {
    mount();
    expect(switchItem().props.testID).toBe('settings-math-rendering');
    expect(switchItem().props.label).toBe('settings.mathRendering.title');
    expect(switchItem().props.value).toBe(true);

    await act(async () => switchItem().props.onValueChange(false));
    expect(mockSetMathRenderingEnabled).toHaveBeenLastCalledWith(false, undefined);
    mockIsMathRenderingEnabled = false;
    act(() => renderer!.update(<MathRenderingSetting />));
    expect(switchItem().props.value).toBe(false);

    await act(async () => switchItem().props.onValueChange(true));
    expect(mockSetMathRenderingEnabled).toHaveBeenLastCalledWith(true, undefined);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  test('disables the switch until the preference write finishes', async () => {
    let finishSave!: () => void;
    mockSetMathRenderingEnabled.mockReturnValueOnce(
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

  test('keeps the saved value and shows a translated error when saving fails', async () => {
    mockIsMathRenderingEnabled = true;
    mockSetMathRenderingEnabled.mockRejectedValueOnce(new Error('write failed'));
    mount();

    await act(async () => switchItem().props.onValueChange(false));

    expect(switchItem().props.value).toBe(true);
    expect(switchItem().props.disabled).toBe(false);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'settings.mathRendering.saveFailed',
      variant: 'danger',
    });
  });
});
