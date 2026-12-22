import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Spinner } from '../../loading/spinner';
import { ProgressBar } from '../progress-bar';
import { ProgressRing } from '../progress-ring';
import { ProgressSteps } from '../progress-steps';
import { ProgressTrack } from '../progress-track';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('react-native-svg', () => {
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: object) => React.createElement('Svg', props),
    Circle: (props: object) => React.createElement('Circle', props),
    G: (props: object) => React.createElement('G', props),
  };
});
jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('CircleAlertIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/circle-check', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('CircleCheckIcon', props),
}));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('../../loading/spinner/spinner-control/spinner-control', () => ({
  SpinnerControl: (props: object) => jest.requireActual('react').createElement('Activity', props),
}));
const mockReadColor = jest.fn((token: string | string[]) =>
  Array.isArray(token) ? token.map((item) => `${item}-test`) : 'foreground-test',
);
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (token: string | string[]) => mockReadColor(token),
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

it('renders ProgressRing for indeterminate, determinate, and terminal states', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<ProgressRing percent={null} label="Downloading" detail="Preparing" />);
  });
  const progress = () => tree.root.findByProps({ accessibilityRole: 'progressbar' }).props;
  expect(progress().accessibilityLabel).toBe('Downloading');
  expect(progress().accessibilityValue).toBeUndefined();
  act(() => {
    tree.update(<ProgressRing percent={42.4} label="Downloading" detail="42%" />);
  });
  expect(progress().accessibilityValue).toEqual({ min: 0, max: 100, now: 42 });
  act(() => {
    tree.update(<ProgressRing percent={100} label="Complete" tone="success" />);
  });
  expect(tree!.root.findByType('CircleCheckIcon' as never)).toBeTruthy();
  act(() => {
    tree.update(<ProgressRing percent={50} label="Failed" tone="error" />);
  });
  expect(tree!.root.findByType('CircleAlertIcon' as never)).toBeTruthy();
  act(() => tree.unmount());
});

it('renders ProgressSteps rows with distinct status indicators and details', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <ProgressSteps
        testID="steps"
        steps={[
          { id: 'link', label: 'Check link', status: 'done' },
          { id: 'download', label: 'Download export', detail: '42%', status: 'active' },
          { id: 'read', label: 'Extract & validate', status: 'pending' },
          { id: 'import', label: 'Import conversations', detail: 'Failed', status: 'error' },
        ]}
      />,
    );
  });
  expect(tree!.root.findByType('CircleCheckIcon' as never)).toBeTruthy();
  expect(tree!.root.findByType('Activity' as never)).toBeTruthy();
  expect(tree!.root.findByType('CircleAlertIcon' as never)).toBeTruthy();
  expect(tree!.root.findByProps({ testID: 'steps-download' }).props.accessibilityLabel).toBe(
    'Download export, 42%',
  );
  act(() => tree.unmount());
});
