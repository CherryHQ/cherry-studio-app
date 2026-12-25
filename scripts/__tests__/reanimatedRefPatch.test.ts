import { Component } from 'react';

const mockFindHost = jest.fn((ref: unknown) => ref);

jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  findHostInstance_DEPRECATED: (ref: unknown) => mockFindHost(ref),
}));

// Reanimated 4.8.1 upstreamed the class-Component check in findHostInstance.native, retiring our
// local _hasAnimatedRef patch. Keep runtime coverage across both source and built entries.
describe.each(['src', 'lib/module'])('Reanimated native ref selection in %s', (entry) => {
  const { findHostInstance } = jest.requireActual<{
    findHostInstance(ref: { _componentRef: object }): unknown;
  }>(`react-native-reanimated/${entry}/platform-specific/findHostInstance.native`);

  test('keeps arbitrary imperative handles out of the Fabric fallback while forwarding class components', () => {
    const handle = { scrollToIndex: jest.fn() };
    const wrapper = { _componentRef: handle };
    expect(findHostInstance(wrapper)).toBe(wrapper);

    class ClassTarget extends Component {}
    const classInstance = new ClassTarget({});
    expect(findHostInstance({ _componentRef: classInstance })).toBe(classInstance);
  });

  test('uses an existing native view or scroll view before consulting Fabric', () => {
    mockFindHost.mockClear();
    const view = { __nativeTag: 6, __internalInstanceHandle: {}, __viewConfig: {} };
    for (const ref of [view, { getNativeScrollRef: () => view }]) {
      expect(findHostInstance({ _componentRef: ref })).toBe(view);
    }
    expect(mockFindHost).not.toHaveBeenCalled();
  });
});
