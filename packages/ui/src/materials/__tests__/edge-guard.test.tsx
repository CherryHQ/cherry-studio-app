import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EdgeGuard } from '../edge-guard';

const mockMaskedView = jest.fn(() => null);

jest.mock('../../components/progressive-blur', () => ({ ProgressiveBlur: 'ProgressiveBlur' }));
jest.mock('@react-native-masked-view/masked-view', () => () => mockMaskedView());
jest.mock('../edge-scrim', () => ({ EdgeScrim: 'EdgeScrim' }));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: className === 'bg-card/70' ? 'rgba(30, 30, 30, 0.7)' : 'rgba(30, 30, 30, 0)',
  }),
}));
test('uses a direct semantic tint gradient and one blur band for the legacy toolbar', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<EdgeGuard.Toolbar />);
  });

  const blur = renderer!.root.findByType('ProgressiveBlur' as never);
  expect(blur.props.iosBands).toHaveLength(1);
  const gradient = renderer!.root.findByType('EdgeScrim' as never);
  expect(gradient.props).toMatchObject({
    colors: ['rgba(30, 30, 30, 0.7)', 'rgba(30, 30, 30, 0.7)', 'rgba(30, 30, 30, 0)'],
    locations: [0, 0.62, 1],
    pointerEvents: 'none',
  });
  expect(mockMaskedView).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});
