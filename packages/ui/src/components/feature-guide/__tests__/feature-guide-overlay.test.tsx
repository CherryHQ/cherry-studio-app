import { BackHandler, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FeatureGuideOverlay } from '../feature-guide-overlay';
import { GuideTarget } from '../guide-target';
import { SpotlightOverlay } from '../spotlight-overlay';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

describe('FeatureGuide CherryUI primitives', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('handles Android back while presented and unsubscribes on hide and unmount', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onDismiss = jest.fn();
    const remove = jest.fn();
    const listen = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    const overlay = (visible: boolean) => (
      <FeatureGuideOverlay
        anchor={{ height: 40, width: 100, x: 16, y: 120 }}
        body="Tap here to switch models."
        isLastStep
        labels={{ done: 'Done', next: 'Next' }}
        mode="spotlight"
        onDismiss={onDismiss}
        onPrimaryPress={jest.fn()}
        title="Model Picker"
        visible={visible}
      />
    );
    act(() => {
      renderer = create(overlay(false));
    });
    expect(listen).not.toHaveBeenCalled();
    act(() => renderer!.update(overlay(true)));
    expect(listen).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));
    const back = listen.mock.calls[0]![1];
    expect(back({ type: 'hardwareBackPress', timeStamp: 1 })).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(overlay(false)));
    expect(remove).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(overlay(true)));
    act(() => renderer!.unmount());
    renderer = undefined;
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('registers and unregisters GuideTarget measurement callbacks', () => {
    const unregister = jest.fn();
    let capturedMeasure: (() => Promise<unknown>) | undefined;

    act(() => {
      renderer = create(
        <GuideTarget
          onRegister={(measure) => {
            capturedMeasure = measure;
            return unregister;
          }}
        >
          <></>
        </GuideTarget>,
      );
    });

    expect(typeof capturedMeasure).toBe('function');
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('omits cutout blocker pressable when allowTargetPress is true', () => {
    const onTargetPress = jest.fn();
    act(() => {
      renderer = create(
        <SpotlightOverlay
          allowTargetPress
          onTargetPress={onTargetPress}
          rect={{ borderRadius: 16, height: 44, width: 120, x: 20, y: 100 }}
        />,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'feature-guide-overlay-cutout' })).toHaveLength(
      0,
    );
  });

  it('advances step when pressing cutout blocker with allowTargetPress false', () => {
    const onTargetPress = jest.fn();
    act(() => {
      renderer = create(
        <SpotlightOverlay
          allowTargetPress={false}
          onTargetPress={onTargetPress}
          rect={{ borderRadius: 16, height: 44, width: 120, x: 20, y: 100 }}
        />,
      );
    });

    const cutout = renderer!.root.findByProps({ testID: 'feature-guide-overlay-cutout' });
    act(() => {
      cutout.props.onPress();
    });
    expect(onTargetPress).toHaveBeenCalledTimes(1);
  });

  it('renders popover labels, version badge, and triggers actions', () => {
    const onPrimaryPress = jest.fn();
    const onSkipPress = jest.fn();
    const onDismiss = jest.fn();

    act(() => {
      renderer = create(
        <FeatureGuideOverlay
          anchor={{ height: 40, width: 100, x: 16, y: 120 }}
          body="Tap here to switch models."
          isLastStep={false}
          labels={{
            done: 'Done',
            next: 'Next',
            skip: 'Skip',
            versionBadge: 'v0.9.0',
          }}
          mode="popover"
          onDismiss={onDismiss}
          onPrimaryPress={onPrimaryPress}
          onSkipPress={onSkipPress}
          title="Model Picker"
          visible
        />,
      );
    });

    const json = JSON.stringify(renderer!.toJSON());
    expect(json).toContain('Model Picker');
    expect(json).toContain('v0.9.0');

    const nextButton = renderer!.root.findByProps({ testID: 'feature-guide-next' });
    act(() => {
      nextButton.props.onPress();
    });
    expect(onPrimaryPress).toHaveBeenCalledTimes(1);

    const skipButton = renderer!.root.findByProps({ testID: 'feature-guide-skip' });
    act(() => {
      skipButton.props.onPress();
    });
    expect(onSkipPress).toHaveBeenCalledTimes(1);
  });
});
