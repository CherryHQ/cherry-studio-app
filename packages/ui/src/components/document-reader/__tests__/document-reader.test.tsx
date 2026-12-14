import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DocumentReader } from '../document-reader';

jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 0 }),
}));

jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual('react');
  return { LegendList: (props: object) => React.createElement('LegendList', props) };
});

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function bottomPadding(element: React.ReactElement, type: 'LegendList' | 'RCTScrollView') {
  act(() => {
    renderer = create(element);
  });
  const [node] = renderer.root.findAll(
    (candidate) =>
      (candidate.type as unknown) === type && 'contentContainerStyle' in candidate.props,
  );
  return node!.props.contentContainerStyle.paddingBottom;
}

it.each([
  ['formatted', 'RCTScrollView'],
  ['text', 'LegendList'],
  ['source', 'LegendList'],
] as const)('keeps %s clear of the bottom safe area unless a footer owns it', (variant, type) => {
  function body(hasFooter: boolean) {
    return variant === 'formatted' ? (
      <DocumentReader hasFooter={hasFooter} variant={variant}>
        Body
      </DocumentReader>
    ) : (
      <DocumentReader hasFooter={hasFooter} text="Body" variant={variant} />
    );
  }
  expect(bottomPadding(body(false), type)).toBe(50);
  act(() => renderer.unmount());
  expect(bottomPadding(body(true), type)).toBe(16);
});
