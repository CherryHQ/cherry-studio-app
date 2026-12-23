import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EdgeGuard } from '../edge-guard';

const mockMaskedView = jest.fn(() => null);
let mockTheme: 'light' | 'dark' = 'light';

jest.mock('../../components/progressive-blur', () => ({ ProgressiveBlur: 'ProgressiveBlur' }));
jest.mock('@react-native-masked-view/masked-view', () => () => mockMaskedView());
jest.mock('../edge-scrim', () => ({ EdgeScrim: 'EdgeScrim' }));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: className.startsWith('bg-constant-black/')
      ? className
      : className === 'bg-card/70'
        ? 'rgba(30, 30, 30, 0.7)'
        : 'rgba(30, 30, 30, 0)',
  }),
  useUniwind: () => ({ theme: mockTheme }),
}));

beforeEach(() => {
  mockTheme = 'light';
  mockMaskedView.mockClear();
});

test('delegates legacy toolbar backdrop to ProgressiveBlur without synthetic BlurView bands or MaskedView', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<EdgeGuard.Toolbar />);
  });

  const blur = renderer!.root.findByType('ProgressiveBlur' as never);
  expect(blur.props).toMatchObject({
    edge: 'top',
    surface: 'chat-background',
    testID: 'chat-header-frosted-backdrop',
    tintStrength: 'regular',
  });
  expect(blur.props.iosBands).toBeUndefined();
  expect(mockMaskedView).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});

test('delegates preview controls guard to scoped bottom ProgressiveBlur matching theme surface', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<EdgeGuard.Controls height={96} />);
  });

  expect(renderer!.root.findByType('ProgressiveBlur' as never).props).toMatchObject({
    edge: 'bottom',
    surface: 'background',
    tintStrength: 'subtle',
  });

  mockTheme = 'dark';
  act(() => renderer!.update(<EdgeGuard.Controls height={96} />));
  expect(renderer!.root.findByType('ProgressiveBlur' as never).props).toMatchObject({
    edge: 'bottom',
    surface: 'popover',
    tintStrength: 'subtle',
  });
  act(() => renderer?.unmount());
});

test('lightens the EdgeGuard.Media bottom gradient to avoid a heavy dark mask behind focus chrome', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<EdgeGuard.Media bottomInset={34} topInset={44} />);
  });

  const scrims = renderer!.root.findAllByType('EdgeScrim' as never);
  expect(scrims).toHaveLength(2);
  expect(scrims[1]!.props.colors).toEqual(['bg-constant-black/0', 'bg-constant-black/30']);
  expect(scrims[1]!.props.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ height: 154 })]),
  );
  act(() => renderer?.unmount());
});
