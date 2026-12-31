import { JobHandlerRegistry } from '../registry';

describe('JobHandlerRegistry', () => {
  it('assembles a deeply frozen production registry', () => {
    const registry = new JobHandlerRegistry(
      { generateImage: jest.fn(), openVideoSession: jest.fn() } as never,
      { startSession: jest.fn() } as never,
      {
        paintingPresenter: {
          canStartInBackground: false,
          shouldHoldLeaseUntilDelivery: false,
          clearOrphans: jest.fn(async () => 0),
          start: jest.fn(),
        },
        translate: (key: string) => key,
      } as never,
      { acquire: jest.fn() } as never,
    );

    expect(registry.entries.map(([type]) => type).sort()).toEqual([
      'painting.generate',
      'video.generate',
    ]);
    expect(Object.isFrozen(registry.entries)).toBe(true);
    for (const entry of registry.entries) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry[1])).toBe(true);
    }
  });
});
