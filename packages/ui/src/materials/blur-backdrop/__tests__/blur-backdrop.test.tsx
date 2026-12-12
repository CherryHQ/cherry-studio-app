import { BlurBackdrop, BlurTargetView } from '@cherrystudio/ui/materials';
import { BlurView } from 'expo-blur';
import { createRef } from 'react';
import { View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('expo-blur', () => ({ BlurView: 'BlurView', BlurTargetView: 'BlurTargetView' }));
jest.mock('uniwind', () => ({ withUniwind: (component: unknown) => component }));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it('leaves the sampled content touchable unless the overlay opts into interaction', () => {
  const target = createRef<ViewInstance>();
  act(() => {
    renderer = create(
      <>
        <BlurTargetView ref={target} />
        <BlurBackdrop
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={target}
          intensity={40}
          tint="dark"
        />
      </>,
    );
  });

  const backdrop = renderer.root.findByType(BlurView);
  expect(backdrop.props.blurTarget).toBe(renderer.root.findByType(BlurTargetView).props.ref);
  expect(backdrop.props).toMatchObject({
    blurMethod: 'dimezisBlurViewSdk31Plus',
    intensity: 40,
    pointerEvents: 'none',
    tint: 'dark',
  });

  act(() => {
    renderer.update(
      <BlurBackdrop pointerEvents="box-none">
        <View testID="action" />
      </BlurBackdrop>,
    );
  });
  const interactive = renderer.root.findByType(BlurView);
  expect(interactive.props.pointerEvents).toBe('box-none');
  expect(interactive.findByType(View).props.testID).toBe('action');
});
