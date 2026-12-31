import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { WebActivity, WebStage } from '../web-activity';

jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@ui/motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('@ui/utils/use-theme-color', () => ({ useThemeColor: () => 'blue' }));
jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@ui/components/surface', () => ({
  Surface: ({ children }: React.PropsWithChildren) => children,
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

it('keeps the page mounted and shares only the visible band when returning control', () => {
  const changeControl = jest.fn();
  const stage = (control: 'user' | 'agent' | 'waiting' | 'paused') => (
    <WebStage
      control={control}
      title="Compare products"
      status={control}
      moveToTopLabel="Move up"
      moveToBottomLabel="Move down"
      action={{ label: 'Change control', testID: 'action', onPress: changeControl }}
    >
      <View testID="page" />
    </WebStage>
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(stage('agent'));
  });
  const page = renderer.root.findByProps({ testID: 'page' });
  const { root } = renderer;
  const [frame, bar] = root.findAllByType(View).filter((view) => view.props.onLayout);
  act(() => renderer.update(stage('user')));
  const handBack = () => root.findByProps({ testID: 'action' }).props.onPress();
  handBack();
  expect(changeControl).not.toHaveBeenCalled();
  frame!.props.onLayout({ nativeEvent: { layout: { height: 640 } } });
  bar!.props.onLayout({ nativeEvent: { layout: { y: 528, height: 100 } } });
  handBack();
  expect(changeControl).toHaveBeenLastCalledWith({ top: 0, bottom: 528 / 640 });
  act(() => root.findByProps({ accessibilityLabel: 'Move up' }).props.onPress());
  expect(root.findByProps({ accessibilityLabel: 'Move down' })).toBeDefined();
  expect(changeControl).toHaveBeenCalledTimes(1);
  frame!.props.onLayout({ nativeEvent: { layout: { height: 480 } } });
  bar!.props.onLayout({ nativeEvent: { layout: { y: 12, height: 100 } } });
  handBack();
  expect(changeControl).toHaveBeenLastCalledWith({ top: 112 / 480, bottom: 1 });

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
