import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceDefaults, type PreferenceKeyType } from '@/shared/data/preference';

import { MathRenderingSetting } from '../MathRenderingSetting';

const mockSetValue = jest.fn().mockResolvedValue(undefined);
const mockUsePreference = jest.fn((key: PreferenceKeyType) => [
  PreferenceDefaults[key],
  mockSetValue,
]);

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: PreferenceKeyType) => mockUsePreference(key),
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
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});

test('shows the default math rendering setting and persists a change to its preference', async () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<MathRenderingSetting />);
  });
  const item = renderer.root.findByType('SwitchItem' as never);
  expect(mockUsePreference).toHaveBeenCalledWith('chat.math_rendering.enabled');
  expect(item.props).toMatchObject({
    testID: 'settings-math-rendering',
    label: 'settings.mathRendering.title',
    value: true,
  });

  await act(async () => item.props.onValueChange(false));
  expect(mockSetValue).toHaveBeenCalledWith(false, undefined);
  act(() => renderer.unmount());
});
