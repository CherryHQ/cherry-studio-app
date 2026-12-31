import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { IndexBackdrop } from '../index-backdrop';

jest.mock('@ui/components/surface', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    Surface: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('Surface', props, children),
  };
});

describe('IndexBackdrop', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders a pill chrome Surface for the rail without translucent background overrides', () => {
    act(() => {
      renderer = create(<IndexBackdrop variant="rail" />);
    });

    const surface = renderer!.root.findByType('Surface' as never);
    expect(surface.props).toMatchObject({
      shape: 'pill',
      style: StyleSheet.absoluteFill,
      tone: 'chrome',
    });
    expect(surface.props.className).toBeUndefined();
  });

  test('wraps preview children inside a tinted popover card Surface', () => {
    act(() => {
      renderer = create(
        <IndexBackdrop variant="preview">
          <View testID="preview-content" />
        </IndexBackdrop>,
      );
    });

    const surface = renderer!.root.findByType('Surface' as never);
    expect(surface.props).toMatchObject({
      className: 'shadow-none',
      shape: 'card',
      tone: 'popover-tinted',
    });
    expect(surface.findByProps({ testID: 'preview-content' })).toBeDefined();
  });
});
