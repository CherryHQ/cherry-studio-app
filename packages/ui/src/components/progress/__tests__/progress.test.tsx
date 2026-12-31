import { Spinner } from '@ui/components/loading/spinner';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressBar } from '../progress-bar';
import { ProgressTrack } from '../progress-track';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('@ui/motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('@ui/components/loading/spinner/spinner-control', () => ({
  SpinnerControl: (props: object) => jest.requireActual('react').createElement('Activity', props),
}));
const mockReadColor = jest.fn((token: string) => `${token}-test`);
jest.mock('@ui/utils/use-theme-color', () => ({
  useThemeColor: (token: string) => mockReadColor(token),
}));

it('mounts a foreground color subscription only when requested', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<Spinner size="sm" />);
  });
  expect(mockReadColor).not.toHaveBeenCalled();
  act(() => tree.update(<Spinner size="sm" color="foreground" />));
  expect(tree!.root.findByType('Activity' as never).props.color).toBe('foreground-test');
  act(() => tree.unmount());
});

it('switches from preparing to zero and clamps invalid totals without losing the label', () => {
  const panel = (value: number | null) => (
    <ProgressBar layout="panel" label="Updating" percent={value} preparingLabel="Preparing" />
  );
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(panel(null));
  });
  const progress = () => tree.root.findByProps({ accessibilityRole: 'progressbar' }).props;
  expect(progress().accessibilityLabel).toBe('Preparing');
  expect(progress().accessibilityValue).toBeUndefined();
  act(() => tree.update(panel(0)));
  expect(progress().accessibilityLabel).toBe('Updating');
  expect(progress().accessibilityValue.now).toBe(0);
  act(() => tree.update(<ProgressBar label="Working" percent={120} />));
  expect(progress().accessibilityValue.now).toBe(100);
  act(() => tree.update(<ProgressTrack percent={-1} />));
  expect(progress().accessibilityValue.now).toBe(0);
  act(() => tree.unmount());
});
