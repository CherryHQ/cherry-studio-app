import { createFrameLoop } from '../frame-loop';
afterEach(() => {
  jest.restoreAllMocks();
});
describe('createFrameLoop', () => {
  it('waits for async frame work before queueing the next frame and stops cleanly', async () => {
    const callbacks = new Map<number, (time: number) => void>();
    let nextId = 1;
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
      if (typeof id === 'number') callbacks.delete(id);
    });

    let resolveFrame!: () => void;
    const onFrame = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFrame = resolve;
        }),
    );
    const loop = createFrameLoop(onFrame);

    loop.start();
    expect(callbacks.size).toBe(1);

    const firstCb = callbacks.get(1)!;
    callbacks.delete(1);
    firstCb(16);
    expect(onFrame).toHaveBeenCalledWith(16);
    expect(callbacks.size).toBe(0);

    resolveFrame();
    await Promise.resolve();
    expect(callbacks.size).toBe(1);

    loop.stop();
    expect(callbacks.size).toBe(0);
  });

  it('does not queue another frame when stopped while async frame work is in flight', async () => {
    const callbacks = new Map<number, (time: number) => void>();
    let nextId = 1;
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
      if (typeof id === 'number') callbacks.delete(id);
    });

    let resolveFrame!: () => void;
    const loop = createFrameLoop(
      () =>
        new Promise<void>((resolve) => {
          resolveFrame = resolve;
        }),
    );

    loop.start();
    const firstCb = callbacks.get(1)!;
    callbacks.delete(1);
    firstCb(16);

    loop.stop();
    resolveFrame();
    await Promise.resolve();
    expect(callbacks.size).toBe(0);
  });
});
