import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Portal } from '../portal';
import { usePortalBackgroundIsolation } from '../portal-accessibility';

function IsolatedOverlay({ active }: { active: boolean }) {
  usePortalBackgroundIsolation(active);
  return null;
}

describe('Portal', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders portalled children at the root PortalHost outside Portal.AccessibilityBoundary and removes them on unmount', () => {
    act(() => {
      renderer = create(
        <Portal.Provider>
          <Portal.AccessibilityBoundary>
            <Text>Behind</Text>
            <Portal name="tooltip">
              <View testID="portalled-overlay">
                <Text>Overlay</Text>
              </View>
            </Portal>
          </Portal.AccessibilityBoundary>
        </Portal.Provider>,
      );
    });

    const overlay = renderer!.root.findByProps({ testID: 'portalled-overlay' });
    const boundary = renderer!.root
      .findAllByType(View)
      .find((node) => node.props.collapsable === false && node.props.className === 'flex-1')!;
    expect(boundary.findAllByProps({ testID: 'portalled-overlay' })).toHaveLength(0);
    expect(overlay).toBeDefined();

    act(() => {
      renderer!.update(
        <Portal.Provider>
          <Portal.AccessibilityBoundary>
            <Text>Behind</Text>
          </Portal.AccessibilityBoundary>
        </Portal.Provider>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'portalled-overlay' })).toHaveLength(0);
  });

  test('falls back inline when no Portal.Provider is mounted', () => {
    act(() => {
      renderer = create(
        <Portal name="inline">
          <View testID="inline-child" />
        </Portal>,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'inline-child' })).toBeDefined();
  });

  test('tracks active overlay count inside Portal.AccessibilityBoundary', () => {
    act(() => {
      renderer = create(
        <Portal.AccessibilityBoundary>
          <IsolatedOverlay active={false} />
        </Portal.AccessibilityBoundary>,
      );
    });

    const findBoundary = () =>
      renderer!.root
        .findAllByType(View)
        .find((node) => node.props.collapsable === false && node.props.className === 'flex-1')!;

    expect(findBoundary().props.accessibilityElementsHidden).toBe(false);
    expect(findBoundary().props.importantForAccessibility).toBe('auto');

    act(() => {
      renderer!.update(
        <Portal.AccessibilityBoundary>
          <IsolatedOverlay active />
        </Portal.AccessibilityBoundary>,
      );
    });

    expect(findBoundary().props.accessibilityElementsHidden).toBe(true);
    expect(findBoundary().props.importantForAccessibility).toBe('no-hide-descendants');
  });
});
