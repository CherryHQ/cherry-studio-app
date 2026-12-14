import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProviderConfiguration } from '../ProviderConfiguration';

let mockInsets = { bottom: 28, left: 0, right: 0, top: 32 };

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../../../../../../packages/ui/src/components/sortable', () => ({
  get Sortable() {
    return jest.requireMock('@cherrystudio/ui/components').Sortable;
  },
  get useSortableScrollController() {
    return jest.requireMock('@cherrystudio/ui/components').useSortableScrollController;
  },
}));
jest.mock('../../../../../../../../packages/ui/src/components/scroll-interaction', () => ({
  get ScrollInteractionBoundary() {
    return jest.requireMock('@cherrystudio/ui/components').ScrollInteractionBoundary;
  },
}));
jest.mock('../../../../../../../../packages/ui/src/components/loading/spinner', () => ({
  get Spinner() {
    return jest.requireMock('@cherrystudio/ui/components').Spinner;
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    FormPage: jest.requireActual('@cherrystudio/ui/components').FormPage,

    ScrollInteractionBoundary: ({
      children,
    }: {
      children: (handlers: Record<string, unknown>) => ReactNode;
    }) => createElement('ScrollInteractionBoundary', null, children({})),
    Sortable: {
      Root: ({ children }: { children: (state: { isDragging: boolean }) => ReactNode }) =>
        createElement('SortableRoot', null, children({ isDragging: false })),
    },
    Spinner: (props: object) => createElement('Spinner', props),
    useSortableScrollController: () => ({
      controller: {},
      onScroll: jest.fn(),
      setRef: jest.fn(),
    }),
  };
});

jest.mock('react-native-keyboard-controller', () => {
  const { createElement } = jest.requireActual('react');
  return {
    KeyboardAwareScrollView: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('KeyboardAwareScrollView', props, children),
  };
});

jest.mock('@/frontend/components/Policy', () => ({
  PolicyEditable: ({ children }: { children?: ReactNode }) => children,
  PolicyGroup: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('../components/ProviderAccountSection', () => ({ ProviderAccountSection: () => null }));
jest.mock('../components/ProviderAddressSection', () => ({ ProviderAddressSection: () => null }));
jest.mock('../components/ProviderApiKeysSection', () => ({ ProviderApiKeysSection: () => null }));
jest.mock('../components/ProviderConnectionTestSection', () => ({
  ProviderConnectionTestSection: () => null,
}));
jest.mock('../components/ProviderIdentitySection', () => ({ ProviderIdentitySection: () => null }));
jest.mock('../components/ProviderVertexAuthSection', () => ({
  ProviderVertexAuthSection: () => null,
}));

describe('ProviderConfiguration bottom inset handling', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('adds bottom safe-area inset when no sticky bottomAction is present, and delegates it when bottomAction is present', () => {
    mockInsets = { bottom: 28, left: 0, right: 0, top: 32 };

    act(() => {
      renderer = create(<ProviderConfiguration value={undefined} />);
    });

    const scrollViewWithoutAction = renderer!.root.findByType('KeyboardAwareScrollView' as never);
    expect(StyleSheet.flatten(scrollViewWithoutAction.props.contentContainerStyle)).toMatchObject({
      flexGrow: 1,
      paddingBottom: 28,
    });

    act(() => {
      renderer!.update(<ProviderConfiguration bottomAction={<View />} value={undefined} />);
    });

    const scrollViewWithAction = renderer!.root.findByType('KeyboardAwareScrollView' as never);
    expect(StyleSheet.flatten(scrollViewWithAction.props.contentContainerStyle)).toEqual({
      flexGrow: 1,
    });
  });
});
