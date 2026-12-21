import { fireEvent, render } from '@testing-library/react-native';

import { FeatureGuideOverlay } from '../feature-guide-overlay';
import { GuideTarget } from '../guide-target';
import { SpotlightOverlay } from '../spotlight-overlay';

describe('FeatureGuide CherryUI primitives', () => {
  it('registers and unregisters GuideTarget measurement callbacks', async () => {
    const unregister = jest.fn();
    let capturedMeasure: (() => Promise<unknown>) | undefined;

    const { unmount } = render(
      <GuideTarget
        onRegister={(measure) => {
          capturedMeasure = measure;
          return unregister;
        }}
      >
        <></>
      </GuideTarget>,
    );

    expect(typeof capturedMeasure).toBe('function');
    unmount();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('omits cutout blocker pressable when allowTargetPress is true', () => {
    const onTargetPress = jest.fn();
    const { queryByTestId } = render(
      <SpotlightOverlay
        allowTargetPress
        onTargetPress={onTargetPress}
        rect={{ borderRadius: 16, height: 44, width: 120, x: 20, y: 100 }}
      />,
    );
    expect(queryByTestId('feature-guide-overlay-cutout')).toBeNull();
  });

  it('advances step when pressing cutout blocker with allowTargetPress false', () => {
    const onTargetPress = jest.fn();
    const { getByTestId } = render(
      <SpotlightOverlay
        allowTargetPress={false}
        onTargetPress={onTargetPress}
        rect={{ borderRadius: 16, height: 44, width: 120, x: 20, y: 100 }}
      />,
    );
    fireEvent.press(getByTestId('feature-guide-overlay-cutout'));
    expect(onTargetPress).toHaveBeenCalledTimes(1);
  });

  it('renders popover labels, version badge, and triggers actions', () => {
    const onPrimaryPress = jest.fn();
    const onSkipPress = jest.fn();
    const onDismiss = jest.fn();

    const { getByTestId, getByText } = render(
      <FeatureGuideOverlay
        anchor={{ height: 40, width: 100, x: 16, y: 120 }}
        body="Tap here to switch models."
        isLastStep={false}
        labels={{
          done: 'Done',
          next: 'Next',
          progress: '1 / 3',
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

    expect(getByText('Model Picker')).toBeTruthy();
    expect(getByText('v0.9.0')).toBeTruthy();
    expect(getByText('1 / 3')).toBeTruthy();
    fireEvent.press(getByTestId('feature-guide-next'));
    expect(onPrimaryPress).toHaveBeenCalledTimes(1);
    fireEvent.press(getByTestId('feature-guide-skip'));
    expect(onSkipPress).toHaveBeenCalledTimes(1);
  });
});
