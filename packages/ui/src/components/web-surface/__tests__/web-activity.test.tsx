import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { WebActivity, WebStage } from '../web-activity';

jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('../../../utils/use-theme-color', () => ({ useThemeColor: () => 'blue' }));
jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: React.PropsWithChildren) => children,
}));

it('fits the live viewport in one read-only target and unmounts the page on private or suspended states', () => {
  const open = jest.fn();
  const activity = (control: 'agent' | 'paused' | 'waiting' | 'user') => (
    <WebActivity
      control={control}
      site="example.org"
      status={control}
      accessibilityHint="Open website"
      onPress={open}
      testID="browser-activity"
    >
      <View testID="page" />
    </WebActivity>
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(activity('agent'));
  });
  const { root } = renderer;
  const viewport = root
    .findAllByType(View)
    .find((view) => view.props.onLayout && view.props.accessibilityElementsHidden)!;
  expect(viewport.props).toMatchObject({
    pointerEvents: 'none',
    importantForAccessibility: 'no-hide-descendants',
  });
  act(() => viewport.props.onLayout({ nativeEvent: { layout: { width: 208 } } }));
  const page = root.findByProps({ testID: 'page' });
  expect(StyleSheet.flatten(page.parent!.props.style)).toMatchObject({
    transform: [{ scale: 0.5 }],
    transformOrigin: 'top left',
  });
  act(() => viewport.props.onLayout({ nativeEvent: { layout: { width: 312 } } }));
  expect(root.findByProps({ testID: 'page' })).toBe(page);
  expect(StyleSheet.flatten(page.parent!.props.style).transform).toEqual([{ scale: 0.75 }]);
  for (const control of ['agent', 'waiting', 'user', 'paused'] as const) {
    act(() => renderer.update(activity(control)));
    const targets = root.findAllByProps({ accessibilityRole: 'button' }, { deep: false });
    expect(targets).toHaveLength(1);
    expect(targets[0]!.props.accessibilityLabel).toBe(control + ', example.org');
    if (control !== 'agent') expect(root.findAllByProps({ testID: 'page' })).toHaveLength(0);
    targets[0]!.props.onPress();
  }
  expect(open).toHaveBeenCalledTimes(4);
  act(() => renderer.unmount());
});

it('keeps the preview mounted across takeover and admits touches only under user control', () => {
  const stage = (control: 'user' | 'agent' | 'waiting' | 'paused') => (
    <WebStage
      control={control}
      status={control}
      action={{ label: 'Change control', testID: 'action', onPress: jest.fn() }}
    >
      <View testID="page" />
    </WebStage>
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(stage('agent'));
  });
  const page = renderer.root.findByProps({ testID: 'page' });
  for (const control of ['agent', 'user', 'waiting', 'paused'] as const) {
    act(() => renderer.update(stage(control)));
    expect(renderer.root.findByProps({ testID: 'page' })).toBe(page);
    expect(page.parent!.props).toMatchObject({
      pointerEvents: control === 'user' ? 'auto' : 'none',
      accessibilityElementsHidden: control !== 'user',
      importantForAccessibility: control === 'user' ? 'auto' : 'no-hide-descendants',
    });
  }
  act(() => renderer.unmount());
});
