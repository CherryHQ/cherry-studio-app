import type { ReactNode } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DirectoryPanel } from '../directory-panel';

jest.mock('@ui/components/surface', () => ({
  Surface: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
    return React.createElement(RNView, { ...props, testID: 'surface-mock' }, children);
  },
}));

jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
    return React.createElement(RNView, props, children);
  },
}));

jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

describe('DirectoryPanel', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses the semantic popover-tinted Surface tone', () => {
    act(() => {
      renderer = create(
        <DirectoryPanel closeLabel="Close" onClose={jest.fn()} title="Turns">
          <View />
        </DirectoryPanel>,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'surface-mock' }).props).toMatchObject({
      shape: 'card',
      tone: 'popover-tinted',
    });
  });
});
