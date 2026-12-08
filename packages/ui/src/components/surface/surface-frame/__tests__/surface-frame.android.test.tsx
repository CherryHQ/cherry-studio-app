import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { SurfaceFrame } from '../surface-frame.android';

jest.mock('uniwind', () => ({ useResolveClassNames: jest.fn() }));

describe('SurfaceFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders the complete fallback style without glass dependencies', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card rounded-2xl"
          cornerRadius={16}
          style={{ height: 48 }}
          testID="surface-frame"
          tintClassName="bg-card"
        />,
      );
    });

    const frame = renderer!.root.findByType(View);

    expect(frame.props.className).toBe('bg-card rounded-2xl');
    expect(StyleSheet.flatten(frame.props.style)).toEqual({
      borderRadius: 16,
      height: 48,
      overflow: 'hidden',
    });
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('renders a non-interactive overlay layer when fallbackOverlayClassName is set', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-popover rounded-4xl"
          cornerRadius={32}
          fallbackOverlayClassName="dark:bg-secondary"
          testID="surface-frame"
        >
          <View testID="surface-content" />
        </SurfaceFrame>,
      );
    });

    const frame = renderer!.root.findByProps({ testID: 'surface-frame' });
    const overlay = frame.find(
      (node) => node.type === View && node.props.className === 'dark:bg-secondary',
    );

    expect(frame.props.className).toBe('bg-popover rounded-4xl');
    expect(overlay.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(overlay.props.style)).toEqual({
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    });
    expect(frame.findAllByProps({ testID: 'surface-content' }).length).toBeGreaterThan(0);
  });
});
