import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BlurTargetView } from '../../../materials/blur-backdrop';
import { WebStage } from '../web-activity';

jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('../../../transparency-preferences', () => ({ useLiveReducedTransparency: () => true }));
jest.mock('../../../materials/blur-backdrop', () => ({ BlurTargetView: 'BlurTargetView' }));
jest.mock('../../../utils/use-theme-color', () => ({ useThemeColor: () => 'blue' }));

it('moves the toolbar independently of the live page and its control owner', () => {
  const resume = jest.fn();
  const toolbar = {
    status: 'You have control',
    moveUpLabel: 'Move up',
    moveDownLabel: 'Move down',
    actions: [{ label: 'Hand back', onPress: resume, testID: 'resume' }],
  };
  const stage = (control: 'user' | 'agent' | 'waiting' | 'paused') => (
    <WebStage control={control} toolbar={toolbar}>
      <View testID="page" />
    </WebStage>
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(stage('user'));
  });
  const { root } = renderer;
  const page = root.findByProps({ testID: 'page' });
  act(() => root.findByProps({ accessibilityLabel: 'Move up' }).props.onPress());
  expect(root.findByProps({ accessibilityLabel: 'Move down' })).toBeDefined();
  expect(resume).not.toHaveBeenCalled();
  expect(root.findByType(BlurTargetView).props).toMatchObject({
    pointerEvents: 'auto',
    accessibilityElementsHidden: false,
  });
  for (const control of ['agent', 'waiting', 'paused'] as const) {
    act(() => renderer.update(stage(control)));
    expect(root.findByProps({ testID: 'page' })).toBe(page);
    expect(root.findByType(BlurTargetView).props).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
  }
  act(() => renderer.unmount());
});
