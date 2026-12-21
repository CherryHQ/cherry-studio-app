import { readFileSync } from 'node:fs';

const mockFindHost = jest.fn((ref: unknown) => ref);

jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  findHostInstance_DEPRECATED: (ref: unknown) => mockFindHost(ref),
}));

describe.each(['src', 'lib/module'])('Reanimated native ref selection in %s', (entry) => {
  const { findHostInstance } = jest.requireActual<{
    findHostInstance(ref: { _componentRef: object; _hasAnimatedRef: boolean }): unknown;
  }>(`react-native-reanimated/${entry}/platform-specific/findHostInstance.native`);

  test('keeps arbitrary imperative handles out of the Fabric fallback without opting in', () => {
    const handle = { scrollToIndex: jest.fn() };
    const wrapper = { _componentRef: handle, _hasAnimatedRef: false };
    expect(findHostInstance(wrapper)).toBe(wrapper);
    expect(findHostInstance({ ...wrapper, _hasAnimatedRef: true })).toBe(handle);
  });

  test('uses an existing native view or scroll view before consulting Fabric', () => {
    mockFindHost.mockClear();
    const view = { __nativeTag: 6, __internalInstanceHandle: {}, __viewConfig: {} };
    for (const ref of [view, { getNativeScrollRef: () => view }]) {
      expect(findHostInstance({ _componentRef: ref, _hasAnimatedRef: false })).toBe(view);
    }
    expect(mockFindHost).not.toHaveBeenCalled();
  });

  test.each(['AnimatedComponent', 'AnimatedComponent.native'])(
    '%s marks getAnimatableRef as opt-in',
    (name) => {
      const extension = entry === 'src' ? 'tsx' : 'js';
      const file = readFileSync(
        `node_modules/react-native-reanimated/${entry}/css/component/${name}.${extension}`,
        'utf8',
      );
      expect(file).toContain('_hasAnimatedRef = false');
      expect(file).toMatch(
        /if \(componentRef && componentRef\.getAnimatableRef\) \{\s*this\._hasAnimatedRef = true;\s*return componentRef\.getAnimatableRef\(\)/,
      );
    },
  );
});
