import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mainHeaderScreenOptions } from '../MainHeaderView.ios';

const mockMaskedView = jest.fn(() => null);

jest.mock('@cherrystudio/ui/components', () => ({ ProgressiveBlur: 'ProgressiveBlur' }));
jest.mock('@react-native-masked-view/masked-view', () => () => mockMaskedView());
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('expo-router', () => ({}));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: className === 'bg-card/70' ? 'rgba(30, 30, 30, 0.7)' : 'rgba(30, 30, 30, 0)',
  }),
}));
jest.mock('@/frontend/appShell/layout', () => ({}));
jest.mock('@/frontend/utils/constants', () => ({ isLiquidGlassAvailable: false }));
jest.mock('../../../components/HeaderAction', () => ({}));
jest.mock('../../MainHeaderAgentLabel', () => ({}));
jest.mock('../../useMainHeaderActions', () => ({}));

test('uses a direct semantic tint gradient and one blur band for the legacy toolbar', () => {
  const HeaderBackground = mainHeaderScreenOptions.headerBackground!;
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<HeaderBackground />);
  });

  const blur = renderer!.root.findByType('ProgressiveBlur' as never);
  expect(blur.props.iosBands).toHaveLength(1);
  const gradient = renderer!.root.findByType('LinearGradient' as never);
  expect(gradient.props).toMatchObject({
    colors: ['rgba(30, 30, 30, 0.7)', 'rgba(30, 30, 30, 0.7)', 'rgba(30, 30, 30, 0)'],
    locations: [0, 0.62, 1],
    pointerEvents: 'none',
  });
  expect(mockMaskedView).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});
