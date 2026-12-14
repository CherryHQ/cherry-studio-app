import { BlurBackdrop, BlurTargetView } from '@cherrystudio/ui/materials';
import { BlurView } from 'expo-blur';
import { createRef } from 'react';
import { Platform, View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('expo-blur', () => ({ BlurView: 'BlurView', BlurTargetView: 'BlurTargetView' }));
jest.mock('uniwind', () => ({ withUniwind: (component: unknown) => component }));

const originalOs = Platform.OS;
let renderer: ReactTestRenderer;

afterEach(() => {
  Platform.OS = originalOs;
  act(() => renderer.unmount());
});

it('leaves the sampled content touchable unless the overlay opts into interaction', () => {
  Platform.OS = 'android';
  const target = createRef<ViewInstance>();
  act(() => {
    renderer = create(
      <>
        <BlurTargetView ref={target} />
        <BlurBackdrop blurTarget={target} intensity={40} tint="dark" />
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
  expect(interactive.props.blurMethod).toBeUndefined();
  expect(interactive.props.pointerEvents).toBe('box-none');
  expect(interactive.findByType(View).props.testID).toBe('action');
});

it('discards dynamically supplied blur methods before rendering the native view', () => {
  Platform.OS = 'android';
  const overrides = { blurMethod: 'none', experimentalBlurMethod: 'dimezisBlurView' };
  act(() => {
    renderer = create(<BlurBackdrop {...overrides} blurTarget={createRef<ViewInstance>()} />);
  });
  const { props } = renderer.root.findByType(BlurView);
  expect(props.blurMethod).toBe('dimezisBlurViewSdk31Plus');
  expect(props).not.toHaveProperty('experimentalBlurMethod');
});

it('leaves iOS blur selection to the platform even with a shared target', () => {
  Platform.OS = 'ios';
  act(() => {
    renderer = create(<BlurBackdrop blurTarget={createRef<ViewInstance>()} />);
  });
  expect(renderer.root.findByType(BlurView).props.blurMethod).toBeUndefined();
});
