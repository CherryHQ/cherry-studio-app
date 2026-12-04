import type { ProviderAccountAdapter } from '@/backend/services/providers/account/providerAccountAdapter';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';

import { createDeferredProviderAccountAdapter } from '../createDeferredProviderAccountAdapter';

function createAdapter() {
  return {
    configure: jest.fn(),
    getCapabilities: jest.fn(() => ({ flow: 'interactive' })),
    getStatus: jest.fn(),
    refresh: jest.fn(),
    signIn: jest.fn(),
    logout: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<ProviderAccountAdapter>;
}

describe('createDeferredProviderAccountAdapter', () => {
  it('resolves and configures the adapter on first use only', async () => {
    const adapter = createAdapter();
    const resolve = jest.fn(() => adapter);
    const { port } = createDeferredProviderAccountAdapter(resolve);
    const store = {} as Parameters<ProviderAccountAdapter['configure']>[0];

    port.configure(store);
    expect(resolve).not.toHaveBeenCalled();

    await port.logout('provider');
    await port.logout('provider');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(adapter.configure).toHaveBeenCalledWith(store);
    expect(adapter.logout).toHaveBeenCalledTimes(2);
  });

  it('never creates an adapter after the host stopped', async () => {
    const resolve = jest.fn(createAdapter);
    const { port } = createDeferredProviderAccountAdapter(resolve);

    await port.stop();

    await expect(port.logout('provider')).rejects.toEqual(new ProviderAccountError('cancelled'));
    expect(
      port.getCapabilities({} as Parameters<ProviderAccountAdapter['getCapabilities']>[0]),
    ).toBe(undefined);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('stops an adapter that was already created', async () => {
    const adapter = createAdapter();
    const { port } = createDeferredProviderAccountAdapter(() => adapter);

    await port.logout('provider');
    await port.stop();

    expect(adapter.stop).toHaveBeenCalledTimes(1);
  });
});
