import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataImport } from '../../data-import';
import { Spinner } from '../../loading/spinner';
import { ProgressBar } from '../progress-bar';
import { ProgressRing } from '../progress-ring';
import { ProgressStageCard } from '../progress-stage-card';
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
jest.mock('@cherrystudio/app-icons/icons/check', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('CheckIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('CircleAlertIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/info', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('InfoIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/link', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('LinkIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/x', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('XIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/chevron-down', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('ChevronDownIcon', props),
}));
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('ChevronRightIcon', props),
}));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('../../loading/spinner/spinner-control/spinner-control', () => ({
  SpinnerControl: (props: object) => jest.requireActual('react').createElement('Activity', props),
}));
jest.mock('../../input', () => ({
  Input: (props: object) => jest.requireActual('react').createElement('MockInput', props),
}));
jest.mock('../../button', () => ({
  Button: ({ children, ...props }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('MockButton', props, children),
}));
jest.mock('../../disclosure/disclosure-chevron', () => ({
  PanelChevron: (props: { expanded: boolean }) =>
    jest.requireActual('react').createElement('PanelChevron', props),
}));
jest.mock('../../disclosure/disclosure-content', () => ({
  DisclosureContent: ({ children }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('DisclosureContent', null, children),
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
    tree.update(<ProgressRing percent={100} label="Complete" tone="success" detail="3 chats" />);
  });
  expect(tree!.root.findByType('CheckIcon' as never)).toBeTruthy();
  act(() => {
    tree.update(<ProgressRing percent={5} label="Failed" tone="error" />);
  });
  expect(tree!.root.findByType('CircleAlertIcon' as never)).toBeTruthy();
  act(() => tree.unmount());
});

it('renders ProgressSteps rows with distinct status indicators in card and embedded variants', () => {
  const steps = [
    { id: 'link', label: 'Check link', status: 'done' as const },
    { id: 'download', label: 'Download export', detail: '42%', status: 'active' as const },
    { id: 'read', label: 'Extract & validate', status: 'pending' as const },
    { id: 'import', label: 'Import conversations', detail: 'Failed', status: 'error' as const },
  ];
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<ProgressSteps testID="steps" steps={steps} />);
  });
  expect(tree!.root.findByType('CheckIcon' as never)).toBeTruthy();
  expect(tree!.root.findByType('Activity' as never)).toBeTruthy();
  expect(tree!.root.findByType('CircleAlertIcon' as never)).toBeTruthy();
  expect(tree!.root.findByProps({ testID: 'steps-download' }).props.accessibilityLabel).toBe(
    'Download export, 42%',
  );
  act(() => {
    tree.update(<ProgressSteps testID="steps" steps={steps} variant="embedded" />);
  });
  expect(tree!.root.findByProps({ testID: 'steps' }).props.className).toBeUndefined();
  act(() => tree.unmount());
});

it('renders ProgressStageCard with optional bar, ring, embedded steps, and error notice', () => {
  const steps = [
    { id: 'link', label: 'Check link', status: 'done' as const },
    { id: 'download', label: 'Download export', status: 'error' as const },
  ];
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <ProgressStageCard
        barAside="42%"
        barLabel="Download export"
        percent={42}
        ringLabel="Downloading export: 42%"
        showBar
        steps={steps}
        testID="stage"
        tone="default"
      />,
    );
  });
  const barLabels = () =>
    tree!.root
      .findAllByProps({ accessibilityRole: 'progressbar' })
      .filter((node) => typeof node.type === 'string')
      .map((node) => node.props.accessibilityLabel);
  expect(barLabels()).toEqual(['Download export', 'Downloading export: 42%']);
  act(() => {
    tree.update(
      <ProgressStageCard
        notice="Download failed."
        percent={5}
        ringLabel="Download export"
        showBar={false}
        steps={steps}
        testID="stage"
        tone="error"
      />,
    );
  });
  expect(barLabels()).toEqual(['Download export']);
  expect(tree!.root.findByProps({ children: 'Download failed.' })).toBeTruthy();
  act(() => tree.unmount());
});

it('renders DataImport Hero, LinkCard states, and GuideCard toggle', () => {
  const onPaste = jest.fn();
  const onClear = jest.fn();
  const onToggle = jest.fn();
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <DataImport.Hero
        artwork={jest.requireActual('react').createElement('Artwork')}
        subtitle="Import archive"
        testID="hero"
      />,
    );
  });
  expect(tree!.root.findByType('Artwork' as never)).toBeTruthy();
  act(() => {
    tree.update(
      <DataImport.LinkCard
        clearLabel="Clear"
        label="Export link"
        onChangeText={jest.fn()}
        onClear={onClear}
        onPaste={onPaste}
        pasteLabel="Paste export link"
        status="idle"
        testID="link"
        value=""
      />,
    );
  });
  expect(tree!.root.findByProps({ testID: 'link-paste' })).toBeTruthy();
  act(() => {
    tree.update(
      <DataImport.LinkCard
        clearLabel="Clear"
        label="Export link"
        onChangeText={jest.fn()}
        onClear={onClear}
        onPaste={onPaste}
        pasteLabel="Paste export link"
        status="valid"
        statusMessage="Ready to import"
        testID="link"
        value="https://example.com/export.zip"
      />,
    );
  });
  expect(tree!.root.findByProps({ testID: 'link-clear' })).toBeTruthy();
  expect(tree!.root.findByType('CheckIcon' as never)).toBeTruthy();
  act(() => {
    tree.update(
      <DataImport.GuideCard
        expanded
        onToggle={onToggle}
        steps={['Step one', 'Step two']}
        testID="guide"
        title="How to export"
      />,
    );
  });
  expect(tree!.root.findByProps({ testID: 'guide-toggle' }).props.accessibilityState).toEqual({
    expanded: true,
  });
  expect(tree!.root.findByProps({ children: 'Step one' })).toBeTruthy();
  act(() => tree.unmount());
});
