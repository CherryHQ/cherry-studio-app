import { Button } from '@ui/components/button';
import { Portal } from '@ui/components/portal';
import { OverlayNavigationProvider } from '@ui/components/portal/overlay-navigation';
import { BackHandler, Platform, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Dialog } from '..';

jest.mock('@ui/motion-preferences', () => ({
  useLiveReducedMotion: () => true,
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'bezier' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue: (initial: number) => ({ get: () => initial, set: jest.fn() }),
    withSpring: jest.fn((target: number) => target),
    withTiming: jest.fn((target: number) => target),
  };
});

describe('Dialog & ModalOverlay', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('portals open dialog outside accessibility boundary and isolates background tree', () => {
    const onOpenChange = jest.fn();

    act(() => {
      renderer = create(
        <Portal.Provider>
          <OverlayNavigationProvider>
            <Portal.AccessibilityBoundary>
              <View testID="background-content" />
              <Dialog onOpenChange={onOpenChange} open testID="confirm-dialog" title="Sign out">
                <Dialog.Body>
                  <Text>Session tokens will be cleared.</Text>
                </Dialog.Body>
                <Dialog.Actions>
                  <Button shape="pill" size="lg" variant="default">
                    Confirm
                  </Button>
                </Dialog.Actions>
              </Dialog>
            </Portal.AccessibilityBoundary>
          </OverlayNavigationProvider>
        </Portal.Provider>,
      );
    });

    const dialog = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'confirm-dialog',
    );
    expect(dialog.props.accessibilityViewIsModal).toBe(true);
    expect(
      dialog
        .findAllByType(View)
        .some(
          (node) =>
            typeof node.props.className === 'string' &&
            node.props.className.includes('rounded-3xl border-continuous') &&
            node.props.className.includes('bg-popover'),
        ),
    ).toBe(true);
    expect(
      dialog
        .findAllByType(View)
        .some(
          (node) =>
            typeof node.props.className === 'string' &&
            node.props.className.includes('dark:bg-secondary'),
        ),
    ).toBe(true);

    const isolationBoundary = renderer!.root
      .findAllByType(View)
      .find(
        (node) =>
          node.props.accessibilityElementsHidden === true && node.props.collapsable === false,
      );
    expect(isolationBoundary?.props.importantForAccessibility).toBe('no-hide-descendants');

    act(() => {
      dialog.props.onAccessibilityEscape();
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('closes on Android hardware back button while open', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const remove = jest.fn();
    let backCallback: Parameters<typeof BackHandler.addEventListener>[1] | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      backCallback = handler;
      return { remove };
    });
    const onOpenChange = jest.fn();

    act(() => {
      renderer = create(
        <Portal.Provider>
          <Portal.AccessibilityBoundary>
            <Dialog onOpenChange={onOpenChange} open title="Confirm">
              <Text>Proceed?</Text>
            </Dialog>
          </Portal.AccessibilityBoundary>
        </Portal.Provider>,
      );
    });

    expect(backCallback?.({} as never)).toBe(true);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    act(() => renderer?.unmount());
    renderer = undefined;
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
