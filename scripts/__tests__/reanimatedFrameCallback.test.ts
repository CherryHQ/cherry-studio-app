import type { FrameCallbackRegistryUI } from 'react-native-reanimated/lib/typescript/frameCallback/commonTypes';

describe.each(['src', 'lib/module'])('Reanimated UI frame registry in %s', (entry) => {
  const { prepareUIRegistry } = jest.requireActual<{ prepareUIRegistry(): void }>(
    `react-native-reanimated/${entry}/frameCallback/FrameCallbackRegistryUI.native`,
  );
  const ui = globalThis as { _frameCallbackRegistry?: FrameCallbackRegistryUI };
  let previous: FrameCallbackRegistryUI | undefined;
  let registry: FrameCallbackRegistryUI;

  beforeEach(() => {
    previous = ui._frameCallbackRegistry;
    prepareUIRegistry();
    registry = ui._frameCallbackRegistry!;
    registry.runCallbacks = jest.fn();
  });

  afterEach(() => {
    if (previous === undefined) delete ui._frameCallbackRegistry;
    else ui._frameCallbackRegistry = previous;
  });

  test('ignores activation, deactivation and teardown before registration', () => {
    registry.manageStateFrameCallback(0, true);
    registry.manageStateFrameCallback(0, false);
    registry.unregisterFrameCallback(0);

    expect(registry.runCallbacks).not.toHaveBeenCalled();
    expect(registry.activeFrameCallbacks.size).toBe(0);
    expect(registry.nextCallId).toBe(0);
  });

  test('ignores stale requests without interrupting another active callback', () => {
    registry.registerFrameCallback(jest.fn(), 0);
    registry.registerFrameCallback(jest.fn(), 1);
    registry.manageStateFrameCallback(0, true);
    registry.manageStateFrameCallback(1, true);
    registry.unregisterFrameCallback(1);
    registry.unregisterFrameCallback(1);
    registry.manageStateFrameCallback(1, true);

    expect(registry.frameCallbackRegistry.has(1)).toBe(false);
    expect([...registry.activeFrameCallbacks]).toEqual([0]);
    expect(registry.nextCallId).toBe(0);
    const live = registry.frameCallbackRegistry.get(0)!;
    live.startTime = 42;
    registry.manageStateFrameCallback(0, false);
    expect(live.startTime).toBeNull();
    expect(registry.activeFrameCallbacks.size).toBe(0);
    expect(registry.nextCallId).toBe(1);
  });
});
