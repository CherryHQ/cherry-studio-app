import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ImageParamDraft,
  ResolvedImageGenerationMode,
} from '@/shared/utils/imageGenerationParams';

import { PaintingSettingsBottomSheet } from '../PaintingSettingsBottomSheet';

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/minus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/plus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/rotate-ccw', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const children = ({ children }: { children?: ReactNode }) => children;
  const node = (type: string) => {
    const Component = (props: Record<string, unknown>) =>
      React.createElement(type, props, props.children as ReactNode);
    Component.displayName = type;
    return Component;
  };
  return {
    BottomSheet: node('sheet'),
    Button: Object.assign(node('button'), { Label: children }),
    DisclosureChevron: () => null,
    DisclosureContent: children,
    Input: node('input'),
    Section: Object.assign(children, { RadioItem: node('radio-item') }),
    Slider: () => null,
    Switch: () => null,
    TextField: Object.assign(node('text-field'), { Error: children, Label: children }),
  };
});
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { selection: jest.fn() } }));
let mockReducedMotion = false;
let mockOnAnimationFinished: ((finished: boolean) => void) | undefined;
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const { View: AnimatedView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: { bezier: () => jest.fn(), linear: jest.fn() },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (resolve: () => unknown) => resolve(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (initial: number) => {
      const value = useRef(initial);
      return { get: () => value.current, set: (next: number) => (value.current = next) };
    },
    withTiming: (value: number, _config: unknown, onFinish?: (finished: boolean) => void) => {
      mockOnAnimationFinished = onFinish;
      return value;
    },
  };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (finish: () => void) => finish() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count === undefined ? key : `${key} ${options.count}`,
  }),
}));

const quality = { type: 'enum' as const, options: ['standard', 'hd'], default: 'standard' };
const personGeneration = {
  type: 'enum' as const,
  options: ['DONT_ALLOW', 'ALLOW_ADULT', 'ALLOW_ALL'],
};

function renderSheet(
  supports: ResolvedImageGenerationMode['definition']['supports'],
  initialValues: ImageParamDraft = {},
  onReset?: () => void,
) {
  const onValueChange = jest.fn();
  function Harness() {
    const [values, setValues] = useState(initialValues);
    return (
      <PaintingSettingsBottomSheet
        onDismiss={jest.fn()}
        onReset={onReset}
        onValueChange={(key, value) => {
          onValueChange(key, value);
          setValues((current) => ({ ...current, [key]: value }));
        }}
        resolvedMode={{ mode: 'generate', definition: { supports } }}
        values={values}
      />
    );
  }

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Harness />);
  });
  const find = (testID: string) => renderer.root.findByProps({ testID });
  return {
    find,
    onValueChange,
    measureBody: (width: number) => {
      const body = renderer.root
        .findAllByType(View)
        .find(
          (node) =>
            node.props.onLayout && node.props.className === 'min-h-0 flex-1 overflow-hidden',
        );
      act(() => body?.props.onLayout({ nativeEvent: { layout: { width } } }));
    },
    press: (testID: string) => act(() => find(testID).props.onPress()),
    has: (testID: string) => renderer.root.findAllByProps({ testID }).length > 0,
    hasText: (value: string) =>
      renderer.root.findAllByType(Text).some((node) => node.props.children === value),
  };
}

describe('PaintingSettingsBottomSheet', () => {
  beforeEach(() => {
    mockReducedMotion = false;
    mockOnAnimationFinished = undefined;
  });

  it('opens a short enum in the same large sheet and returns on selection', () => {
    const sheet = renderSheet({ quality });
    const root = 'painting-setting-quality';
    expect(sheet.find(root).props.value).toBe('painting.settings.option.standard');

    sheet.press(root);
    expect(sheet.find('painting-settings').props).toMatchObject({
      avoidKeyboard: true,
      size: 'large',
      title: 'painting.settings.param.quality',
    });
    expect(sheet.find('painting-setting-option-quality-standard').props.selected).toBe(true);

    sheet.press('painting-setting-option-quality-hd');
    expect(sheet.onValueChange).toHaveBeenCalledWith('quality', 'hd');
    expect(sheet.has('painting-setting-options-quality')).toBe(false);
    expect(sheet.find(root).props.value).toBe('painting.settings.option.hd');
  });

  it('shows tier-style chips as an ordinary enum row and keeps the unset option', () => {
    const sheet = renderSheet({
      imageResolution: { type: 'enum', render: 'chips', options: ['1K', '2K', '4K'] },
    });
    const row = 'painting-setting-imageResolution';
    expect(sheet.find(row).props.value).toBe('painting.settings.option.auto');
    sheet.press(row);
    expect(sheet.find('painting-setting-option-imageResolution-auto').props.selected).toBe(true);
    sheet.press('painting-setting-option-imageResolution-4K');
    expect(sheet.find(row).props.value).toBe('4K');

    sheet.press(row);
    sheet.press('painting-setting-option-imageResolution-auto');
    expect(sheet.onValueChange).toHaveBeenLastCalledWith('imageResolution', undefined);
    expect(sheet.has('painting-setting-options-imageResolution')).toBe(false);
  });

  it('marks an explicit auto option selected when an optional enum has no default', () => {
    const sheet = renderSheet({
      quality: { type: 'enum', options: ['auto', 'low', 'high'] },
    });
    const row = 'painting-setting-quality';
    expect(sheet.find(row).props.value).toBe('painting.settings.option.auto');
    sheet.press(row);
    expect(sheet.find('painting-setting-option-quality-auto').props.selected).toBe(true);
    expect(sheet.find('painting-setting-option-quality-high').props.selected).toBe(false);
  });

  it('retains an outgoing page until its animation finishes and keeps a new page on interruption', () => {
    const sheet = renderSheet({ quality, personGeneration });
    const row = 'painting-setting-quality';
    const page = 'painting-setting-options-quality';
    sheet.measureBody(360);
    sheet.press(row);
    sheet.press('painting-setting-option-quality-hd');
    expect(sheet.has(page)).toBe(true);
    const finishPop = mockOnAnimationFinished;
    sheet.press(row);
    act(() => finishPop?.(true));
    expect(sheet.has(page)).toBe(true);
    act(() => sheet.find('painting-settings').props.backAction.onPress());
    act(() => mockOnAnimationFinished?.(true));
    expect(sheet.has(page)).toBe(false);
  });

  it('clears the outgoing page immediately with reduced motion at a measured width', () => {
    mockReducedMotion = true;
    const sheet = renderSheet({ quality });
    sheet.measureBody(360);
    sheet.press('painting-setting-quality');
    act(() => sheet.find('painting-settings').props.backAction.onPress());
    expect(sheet.has('painting-setting-options-quality')).toBe(false);
  });

  it('uses a horizontal card strip and opens missing custom dimensions on the first tap', () => {
    const sheet = renderSheet(
      {
        customSize: { maxSide: 2048, minSide: 512, type: 'size' },
        size: { type: 'enum', render: 'chips', options: ['auto', '1024x1024', '1536x1024'] },
      },
      { size: '1536x1024' },
    );
    expect(sheet.find('painting-setting-ratio-strip-size').props.horizontal).toBe(true);
    expect(sheet.find('painting-setting-ratio-size-1536x1024').props.accessibilityLabel).toBe(
      '3:2 · 1536×1024',
    );
    expect(sheet.has('painting-setting-customSize')).toBe(false);

    sheet.press('painting-setting-ratio-size-custom');
    expect(sheet.onValueChange).toHaveBeenCalledWith('size', 'custom');
    expect(sheet.has('painting-setting-custom-size-page')).toBe(true);
    expect(sheet.find('painting-setting-customSize').props.value).toBe('painting.settings.notSet');
    const width = sheet.find('painting-setting-custom-size-width');
    const height = sheet.find('painting-setting-custom-size-height');
    expect(width.props.keyboardType).toBe('number-pad');
    act(() => width.props.onChangeText('256'));
    act(() => height.props.onChangeText('1024'));
    expect(sheet.find('painting-setting-customSize').props.value).toBe(
      'painting.settings.needsFix',
    );
    act(() => width.props.onChangeText('1536'));
    sheet.press('painting-setting-custom-size-done');
    expect(sheet.has('painting-setting-custom-size-page')).toBe(false);
    expect(sheet.find('painting-setting-customSize').props.value).toBe('1536 × 1024 px');

    sheet.press('painting-setting-ratio-size-custom');
    expect(sheet.has('painting-setting-custom-size-page')).toBe(false);
    sheet.press('painting-setting-customSize');
    expect(sheet.find('painting-setting-custom-size-width').props.value).toBe('1536');
  });

  it('links both GIF restrictions to the format selector and restores other options after switching', () => {
    const sheet = renderSheet({
      size: {
        type: 'enum',
        render: 'chips',
        default: 'auto',
        options: ['auto', '1024x1024', '1536x1024'],
      },
      background: { type: 'enum', default: 'opaque', options: ['opaque', 'transparent'] },
      outputFormat: { type: 'enum', default: 'gif', options: ['gif', 'png'] },
    });
    expect(sheet.has('painting-setting-ratio-strip-size')).toBe(false);
    expect(sheet.hasText('painting.settings.gifSizeHint')).toBe(true);
    expect(sheet.hasText('painting.settings.gifBackgroundHint')).toBe(true);

    sheet.press('painting-setting-gif-format-hint-background');
    expect(sheet.has('painting-setting-options-outputFormat')).toBe(true);
    act(() => sheet.find('painting-settings').props.backAction.onPress());

    sheet.press('painting-setting-gif-format-hint-size');
    sheet.press('painting-setting-option-outputFormat-png');
    expect(sheet.has('painting-setting-gif-format-hint-size')).toBe(false);
    expect(sheet.has('painting-setting-gif-format-hint-background')).toBe(false);
    expect(sheet.has('painting-setting-ratio-strip-size')).toBe(true);
  });

  it('increments and decrements a small integer range in place and stops at its bounds', () => {
    const sheet = renderSheet({ numImages: { type: 'range', min: 1, max: 3, default: 2 } });
    const decrement = 'painting-setting-stepper-dec-numImages';
    const increment = 'painting-setting-stepper-inc-numImages';
    sheet.press(increment);
    expect(sheet.onValueChange).toHaveBeenLastCalledWith('numImages', 3);
    expect(sheet.find(increment).props.disabled).toBe(true);
    sheet.press(increment);
    expect(sheet.onValueChange).toHaveBeenCalledTimes(1);

    sheet.press(decrement);
    sheet.press(decrement);
    expect(sheet.onValueChange).toHaveBeenLastCalledWith('numImages', 1);
    expect(sheet.find(decrement).props.disabled).toBe(true);
    sheet.press(decrement);
    expect(sheet.onValueChange).toHaveBeenCalledTimes(3);
  });

  it('shows the filled status for long text and supports editing and clearing on a subpage', () => {
    const sheet = renderSheet(
      { negativePrompt: { type: 'text', multiline: true } },
      { negativePrompt: 'No clouds' },
    );
    const row = 'painting-setting-negativePrompt';
    expect(sheet.find(row).props.value).toBe('painting.settings.filled');

    sheet.press(row);
    expect(sheet.has('painting-setting-text-page-negativePrompt')).toBe(true);
    expect(sheet.find('painting-setting-text-input-negativePrompt').props).toMatchObject({
      multiline: true,
      value: 'No clouds',
    });
    sheet.press('painting-setting-text-clear-negativePrompt');
    expect(sheet.onValueChange).toHaveBeenCalledWith('negativePrompt', '');
    sheet.press('painting-setting-text-done-negativePrompt');
    expect(sheet.has('painting-setting-text-page-negativePrompt')).toBe(false);
    expect(sheet.find(row).props.value).toBe('painting.settings.optional');
  });

  it('shows when advanced parameters changed and preserves open state through a subpage round trip', () => {
    const sheet = renderSheet({ quality, personGeneration }, { personGeneration: 'ALLOW_ALL' });
    const toggle = 'painting-settings-advanced-toggle';
    const row = 'painting-setting-personGeneration';
    expect(sheet.has(row)).toBe(false);
    expect(sheet.hasText('painting.settings.modifiedCount 1')).toBe(true);

    sheet.press(toggle);
    sheet.press(row);
    expect(sheet.find(toggle).props.accessibilityState.expanded).toBe(true);
    sheet.press('painting-setting-option-personGeneration-ALLOW_ADULT');
    expect(sheet.find(toggle).props.accessibilityState.expanded).toBe(true);
    expect(sheet.find(row).props.value).toBe('painting.settings.option.allowAdult');
  });

  it('opens advanced settings automatically when a retained draft needs correction', () => {
    const sheet = renderSheet({ quality, personGeneration }, { personGeneration: 'invalid' });
    expect(sheet.hasText('painting.settings.needsFix')).toBe(true);
    expect(sheet.find('painting-settings-advanced-toggle').props.accessibilityState.expanded).toBe(
      true,
    );
    sheet.press('painting-setting-personGeneration');
    sheet.press('painting-setting-option-personGeneration-auto');
    expect(sheet.hasText('painting.settings.needsFix')).toBe(false);
  });

  it('shows reset only when values differ from defaults', () => {
    const onReset = jest.fn();
    const pristine = renderSheet({ quality }, { quality: 'standard' }, onReset);
    expect(pristine.has('painting-settings-reset')).toBe(false);

    const dirty = renderSheet({ quality }, { quality: 'hd' }, onReset);
    dirty.press('painting-settings-reset');
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('clears an active subpage and restores the root page when the updated mode drops that field', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <PaintingSettingsBottomSheet
          onDismiss={jest.fn()}
          onValueChange={jest.fn()}
          resolvedMode={{
            mode: 'generate',
            definition: {
              supports: {
                quality,
                background: { type: 'enum', options: ['auto', 'transparent'] },
              },
            },
          }}
          values={{}}
        />,
      );
    });

    act(() => renderer.root.findByProps({ testID: 'painting-setting-background' }).props.onPress());
    expect(
      renderer.root.findAllByProps({ testID: 'painting-setting-options-background' }).length,
    ).toBeGreaterThan(0);
    expect(renderer.root.findByProps({ testID: 'painting-settings' }).props.title).toBe(
      'painting.settings.param.background',
    );

    act(() => {
      renderer.update(
        <PaintingSettingsBottomSheet
          onDismiss={jest.fn()}
          onValueChange={jest.fn()}
          resolvedMode={{
            mode: 'edit',
            definition: {
              supports: { quality },
            },
          }}
          values={{}}
        />,
      );
    });

    expect(
      renderer.root.findAllByProps({ testID: 'painting-setting-options-background' }),
    ).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'painting-settings' }).props.title).toBe(
      'painting.settings.title',
    );
    expect(
      renderer.root.findByProps({ testID: 'painting-settings' }).props.backAction,
    ).toBeUndefined();
    act(() => renderer.unmount());
  });
});
