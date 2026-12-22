export interface FrameLoop {
  start(): void;
  stop(): void;
}

/**
 * Runs a frame callback repeatedly until stopped, awaiting async work before queueing the next
 * animation frame so overlapping frames cannot pile up.
 */
export function createFrameLoop(onFrame: (time: number) => void | Promise<void>): FrameLoop {
  let frameId: number | undefined;
  let generation = 0;

  const scheduleNext = (expectedGeneration: number) => {
    if (generation !== expectedGeneration) return;
    frameId = requestAnimationFrame((time) => {
      frameId = undefined;
      if (generation !== expectedGeneration) return;
      const result = onFrame(time);
      if (result && typeof result.then === 'function') {
        void result.then(() => {
          scheduleNext(expectedGeneration);
        });
      } else {
        scheduleNext(expectedGeneration);
      }
    });
  };

  const stop = () => {
    generation += 1;
    if (frameId !== undefined) {
      cancelAnimationFrame(frameId);
      frameId = undefined;
    }
  };

  const start = () => {
    stop();
    scheduleNext(generation);
  };

  return { start, stop };
}
